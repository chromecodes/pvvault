import { Buffer } from 'buffer';
import { File, Directory, Paths, FileMode, type FileHandle } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Unzip, UnzipInflate } from 'fflate';
import { dimsFromBytes } from './imageDims';
import {
  baseName,
  exifDimensions,
  extractExif,
  isSidecarName,
  parseFileMeta,
  parseSidecar,
  sidecarBase,
} from './metadata';
import { decryptBytes, decryptFileTo, getMasterKey, randomId, sha256File } from './crypto';
import { ensureFolderPath, insertItem } from './db';
import type { FileMeta, ImportProgress, ImportSummary, MediaType, VaultItem } from './types';

export type { ImportProgress, ImportSummary };

/** Thrown when a cooperative abort was requested — the import queue treats it as "canceled". */
export class ImportAbortedError extends Error {
  constructor() {
    super('Import aborted');
    this.name = 'ImportAbortedError';
  }
}

/**
 * One event-loop turn between units of work so the UI thread can breathe.
 * setImmediate survives backgrounding (unlike timers); fallback for web.
 */
function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/** Shared option bag for the import pipeline (used by the background queue). */
export interface ImportFilesOptions {
  /** Skip the per-image TFLite embedding (the queue defers it to a backfill pass). */
  deferEmbedding?: boolean;
  /** Cooperative abort — checked between files; throws {@link ImportAbortedError}. */
  shouldAbort?: () => boolean;
  /** Memory gate — awaited before each file; pauses under device memory pressure. */
  memoryGate?: () => Promise<void>;
}

export interface ImportZipOptions extends ImportFilesOptions {
  /** Staging directory name under cache (default 'zip-import'); unique per job lets the queue run resumes cleanly. */
  stagingName?: string;
  /** Archive entry paths already imported on a previous run — skipped on resume. */
  skipPaths?: ReadonlySet<string>;
  /** Called after each entry is fully imported with its archive path (for resume bookkeeping). */
  onEntryImported?: (path: string) => void;
}

/**
 * Vault storage & import pipeline.
 *
 * Files live under <app-private documents>/pvvault/ — invisible to other apps
 * and excluded from Android auto-backup (allowBackup=false). Media is stored as
 * the original bytes inside the app sandbox (protected by OS file-based
 * encryption); the metadata database is SQLCipher-encrypted.
 */

export const vaultDir = new Directory(Paths.document, 'pvvault');
export const vaultFilesDir = new Directory(vaultDir, 'files');
export const vaultThumbsDir = new Directory(vaultDir, 'thumbs');
/** Preserved 2× enhanced versions (`enhanced/<itemId>.x2.jpg`) — durable, unlike cache. */
export const vaultEnhancedDir = new Directory(vaultDir, 'enhanced');
/** Encoded story MP4s — durable documents dir, pruned by the encoder by size. */
export const vaultStoryVideosDir = new Directory(vaultDir, 'story-videos');
/** Queued import archives — durable: Android may clear the cache dir at will. */
export const vaultQueueSrcDir = new Directory(vaultDir, 'queue-src');
/** 1.4.2 derived videos (`derived/<itemId>.adj.mp4`) — transcoded copies with
 * adjustments baked in / codec converted; originals are never modified. */
export const vaultDerivedDir = new Directory(vaultDir, 'derived');

export function ensureVaultDirs(): void {
  for (const dir of [
    vaultDir,
    vaultFilesDir,
    vaultThumbsDir,
    vaultEnhancedDir,
    vaultStoryVideosDir,
    vaultQueueSrcDir,
    vaultDerivedDir,
  ]) {
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
  }
}

/** A single file to import; folderId = destination folder (null = unfiled). */
export interface ImportFile {
  uri: string;
  name: string;
  mediaType: MediaType;
  mimeType?: string | null;
  folderId: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  /** Pre-parsed metadata (e.g. a sidecar found inside a zip) */
  meta?: FileMeta;
  /** ms epoch from a sidecar, when it carries a date */
  dateTaken?: number | null;
  /** Raw bytes already in memory (zip imports) — avoids a re-read for EXIF */
  sourceBytes?: Uint8Array;
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'm4v']);

export function mediaTypeForName(name: string): MediaType | null {
 const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return null;
}

/** Checks the ZIP magic signature (PK\x03\x04) — display names from SAF are unreliable. */
export async function isZipFile(file: File): Promise<boolean> {
  if (file.name.toLowerCase().endsWith('.zip')) return true;
  try {
    const handle = file.open(FileMode.ReadOnly);
    try {
      const head = await handle.readBytes(4);
      return (
        head.length === 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04
      );
    } finally {
      handle.close();
    }
  } catch {
    return false;
  }
}

function extFromName(name: string, fallback: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  return ext && ext.length <= 5 ? ext : fallback;
}

async function makeImageThumbBytes(uri: string): Promise<Uint8Array | null> {
  try {
    const context = ImageManipulator.manipulate(uri, { maxWidth: 512, maxHeight: 512 });
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
    return new File(saved.uri).bytes();
  } catch {
    return null;
  }
}

async function makeVideoThumbBytes(uri: string, durationMs: number | null): Promise<Uint8Array | null> {
  try {
    const time = durationMs && durationMs > 4000 ? Math.round(durationMs * 0.25) : 0;
    const result = await VideoThumbnails.getThumbnailAsync(uri, { time, quality: 0.7 });
    return new File(result.uri).bytes();
  } catch {
    return null;
  }
}

export async function importFiles(
  files: ImportFile[],
  onProgress?: (p: ImportProgress) => void,
  opts?: ImportFilesOptions
): Promise<ImportSummary> {
  ensureVaultDirs();

  const summary: ImportSummary = { imported: 0, skipped: 0, failed: 0 };
  const total = files.length;

  for (let i = 0; i < total; i++) {
    if (opts?.shouldAbort?.()) throw new ImportAbortedError();
    await opts?.memoryGate?.();
    const file = files[i];
    const label = file.name;
    onProgress?.({ done: i, total, current: label, phase: 'encrypt' });

    try {
      // Content hash is still computed — it now groups identical files for the
      // Duplicates feature instead of skipping them on import.
      const hash = await sha256File(file.uri);

      const id = randomId();
      const ext = extFromName(file.name, file.mediaType === 'video' ? 'mp4' : 'jpg');
      const destFile = new File(vaultFilesDir, `${id}.${ext}`);
      // Store the ORIGINAL source bytes as-is: the vault relies on the app
      // sandbox + OS file-based encryption + the SQLCipher-encrypted metadata DB.
      if (destFile.exists) destFile.delete();
      new File(file.uri).copy(destFile);

      // Thumbnail (plain JPEG)
      const thumbBytes =
        file.mediaType === 'image'
          ? await makeImageThumbBytes(file.uri)
          : await makeVideoThumbBytes(file.uri, null);
      let thumbPath: string | null = null;
      if (thumbBytes && thumbBytes.length > 0) {
        const thumbFile = new File(vaultThumbsDir, `${id}.th.jpg`);
        await thumbFile.write(thumbBytes);
        thumbPath = `${id}.th.jpg`;
      }


      // --- extracted metadata: EXIF (camera/phone) + any sidecar file ---
      const bytes =
        file.sourceBytes ??
        (file.mediaType === 'image' ? await new File(file.uri).bytes().catch(() => null) : null);

      let width = file.width ?? null;
      let height = file.height ?? null;
      if ((!width || !height) && bytes) {
        const d = dimsFromBytes(bytes);
        if (d) {
          width = d.width;
          height = d.height;
        }
      }

      const meta: FileMeta = {};
      let dateTaken = file.dateTaken ?? null;
      if (file.mediaType === 'image' && bytes) {
        const exif = await extractExif(bytes);
        if (exif) {
          if (Object.keys(exif.exif).length > 0) meta.exif = exif.exif;
          if (exif.dateTaken && !dateTaken) dateTaken = exif.dateTaken;
          if (!width || !height) {
            const d = exifDimensions(exif.exif);
            if (d) {
              width = d.width;
              height = d.height;
            }
          }
        }
      }
      if (file.meta?.sidecar) meta.sidecar = file.meta.sidecar;
      if (file.meta?.extras) meta.extras = file.meta.extras;

      // Keep the sidecar itself next to the media so it is never lost.
      if (meta.sidecar && meta.sidecar.text) {
        try {
          const sideExt = extFromName(meta.sidecar.name, 'txt');
          const sideFile = new File(vaultFilesDir, `${id}.meta.${sideExt}`);
          if (sideFile.exists) sideFile.delete();
          await sideFile.write(meta.sidecar.text);
          meta.sidecar.path = `${id}.meta.${sideExt}`;
        } catch (e) {
          console.warn('sidecar save failed', e);
        }
      }

      const item: VaultItem = {
        id,
        type: file.mediaType,
        name: file.name,
        file_path: `${id}.${ext}`,
        thumb_path: thumbPath,
        mime: file.mimeType ?? null,
        ext,
        size: new File(file.uri).size,
        width,
        height,
        duration_ms: file.durationMs ?? null,
        date_taken: dateTaken,
        date_added: Date.now(),
        content_hash: hash,
        folder_id: file.folderId,
        meta_json: Object.keys(meta).length > 0 ? JSON.stringify(meta) : null,
        favorite: 0,
      };
      await insertItem(item);

      // k-NN engine: embed images immediately so they're similarity-searchable
      // (the background queue defers this to a low-priority pass after the archive)
      if (file.mediaType === 'image' && !opts?.deferEmbedding) {
        const { computeAndStoreEmbedding } = await import('./embeddings');
        await computeAndStoreEmbedding(item);
      }
      summary.imported++;
    } catch (e) {
      if (e instanceof ImportAbortedError) throw e;
      console.warn('Import failed for', label, e);
      summary.failed++;
    }
    // Let the UI thread breathe between files.
    await yieldToUI();
  }

  onProgress?.({ done: total, total, current: '', phase: 'encrypt' });
  return summary;
}

/** Imports assets picked via the system photo picker. */
export async function importAssets(
  assets: ImagePicker.ImagePickerAsset[],
  folderId: string | null,
  onProgress?: (p: ImportProgress) => void
): Promise<ImportSummary> {
  const files: ImportFile[] = [];
  for (const asset of assets) {
    const mediaType: MediaType | null =
      asset.type === 'video' ? 'video' : asset.type === 'image' ? 'image' : null;
    if (!mediaType) continue;
    files.push({
      uri: asset.uri,
      name: asset.fileName ?? `${mediaType}-${Date.now()}`,
      mediaType,
      mimeType: asset.mimeType,
      folderId,
      width: asset.width || null,
      height: asset.height || null,
      durationMs: asset.duration ?? null,
    });
  }
  return importFiles(files, onProgress);
}

const ZIP_IGNORE = /(^|\/)(__MACOSX|\.)/i;

/** Media entries staged on disk during a streaming zip extraction. */
interface ZipStaged {
  /** full entry path inside the archive */
  path: string;
  file: File;
  size: number;
}

/**
 * Streams a zip archive entry-by-entry to `stageDir` with bounded memory: only
 * the current decompressed chunk is held (never the whole archive), so very
 * large archives — and very large single entries — cannot OOM. Media entries
 * are written straight to staging files; small text sidecars are kept in
 * memory keyed by their base name for association with their media.
 */
async function extractZipToDisk(
  zipUri: string,
  stageDir: Directory,
  onEntry: (name: string) => void,
  opts?: { shouldAbort?: () => boolean }
): Promise<{ media: ZipStaged[]; sidecars: Map<string, { name: string; text: string }> }> {
  const READ_CHUNK = 1024 * 1024;
  const SIDECAR_MAX = 2 * 1024 * 1024;

  const media: ZipStaged[] = [];
  const sidecars = new Map<string, { name: string; text: string }>();

  /** queued write/close work, drained between compressed chunks */
  type Task =
    | { t: 'write'; out: FileHandle; piece: Uint8Array }
    | { t: 'close'; name: string; dest: File; out: FileHandle; size: number };
  let tasks: Task[] = [];

  const unzip = new Unzip((file) => {
    const name = file.name;
    if (name.endsWith('/') || ZIP_IGNORE.test(name)) {
      file.ondata = () => {};
      return;
    }

    const isMedia = mediaTypeForName(name) !== null;
    let dest: File | null = null;
    let out: FileHandle | null = null;
    let size = 0;
    let parts: Uint8Array[] | null = isMedia ? null : []; // sidecar accumulator

    file.ondata = (err, data, final) => {
      if (err) throw err;
      if (data && data.length) {
        if (isMedia) {
          if (!dest || !out) {
            const segs = name.split('/').filter(Boolean);
            const base = segs.pop() ?? 'file';
            dest = new File(stageDir, `${randomId()}_${base}`);
            if (dest.exists) dest.delete();
            dest.create();
            out = dest.open(FileMode.WriteOnly);
          }
          // copy: fflate may reuse its internal buffer after the callback
          tasks.push({ t: 'write', out, piece: new Uint8Array(data) });
          size += data.length;
        } else if (parts) {
          parts.push(new Uint8Array(data));
          size += data.length;
          if (size > SIDECAR_MAX) parts = null; // too big to be a sidecar — discard
        }
      }
      if (final) {
        if (isMedia && dest && out) {
          tasks.push({ t: 'close', name, dest, out, size });
        } else if (!isMedia && parts && size > 0) {
          const segs = name.split('/').filter(Boolean);
          const nm = segs.pop()!;
          if (isSidecarName(nm)) {
            const text = Buffer.concat(parts).toString('utf8');
            sidecars.set(`${segs.join('/')}::${sidecarBase(nm)}`, { name: nm, text });
          }
        }
        dest = null;
        out = null;
        parts = null;
      }
    };
    // Without start() the entry's stream is never enabled and ondata never fires.
    file.start();
  });
  unzip.register(UnzipInflate);

  const zipFile = new File(zipUri);
  const inHandle = zipFile.open(FileMode.ReadOnly);
  try {
    const total = inHandle.size ?? 0;
    let offset = 0;
    while (offset < total) {
      if (opts?.shouldAbort?.()) throw new ImportAbortedError();
      const chunk = await inHandle.readBytes(Math.min(READ_CHUNK, total - offset));
      if (!chunk || chunk.length === 0) break;
      offset += chunk.length;
      unzip.push(chunk, offset >= total);

      // Drain in order — keeps memory to one chunk and preserves write order.
      for (const task of tasks.splice(0)) {
        if (task.t === 'write') {
          await task.out.writeBytes(task.piece);
        } else {
          await task.out.close();
          media.push({ path: task.name, file: task.dest, size: task.size });
          onEntry(task.name);
        }
      }

      // One event-loop turn per 1 MiB chunk keeps the UI thread responsive
      // while large archives decompress.
      await yieldToUI();
    }
  } finally {
    inHandle.close();
  }

  return { media, sidecars };
}

/**
 * Imports a .zip archive of any size. The archive is streamed entry-by-entry to
 * a staging directory (bounded memory — no whole-archive load), preserving the
 * internal folder structure; sidecar files (`…info.json`, `…txt`, …) are
 * attached to their media.
 */
export async function importZip(
  zipUri: string,
  folderId: string | null,
  onProgress?: (p: ImportProgress) => void,
  opts?: ImportZipOptions
): Promise<ImportSummary> {
  onProgress?.({ done: 0, total: 0, current: 'Reading archive…', phase: 'extract' });

  const zipDir = new Directory(Paths.cache, opts?.stagingName ?? 'zip-import');
  if (zipDir.exists) zipDir.delete();
  zipDir.create();

  // Map archive directories to vault folders (created on demand)
  const dirFolderIds = new Map<string, string | null>();
  const folderForPath = async (segments: string[]): Promise<string | null> => {
    let parent = folderId;
    let acc = '';
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      if (!dirFolderIds.has(acc)) {
        dirFolderIds.set(acc, await ensureFolderPath([seg], parent));
      }
      parent = dirFolderIds.get(acc)!;
    }
    return parent;
  };

  const summary: ImportSummary = { imported: 0, skipped: 0, failed: 0 };

  try {
    let extracted = 0;
    const { media, sidecars } = await extractZipToDisk(
      zipUri,
      zipDir,
      (name) => {
        extracted += 1;
        // total unknown while streaming — the overlay renders "N files"
        onProgress?.({ done: extracted, total: 0, current: name, phase: 'extract' });
      },
      { shouldAbort: opts?.shouldAbort }
    );

    const total = media.length;
    for (let i = 0; i < total; i++) {
      if (opts?.shouldAbort?.()) throw new ImportAbortedError();
      const staged = media[i];
      onProgress?.({ done: i, total, current: staged.path, phase: 'extract' });
      try {
        // Resume: this entry was already imported on a previous run.
        if (opts?.skipPaths?.has(staged.path)) {
          summary.skipped++;
          continue;
        }
        const segments = staged.path.split('/').filter(Boolean);
        const name = segments.pop()!;
        const mediaType = mediaTypeForName(name)!;

        const side = sidecars.get(`${segments.join('/')}::${baseName(name)}`);
        const parsedSidecar = side ? parseSidecar(side.name, side.text) : null;
        const meta: FileMeta | undefined = side
          ? {
              sidecar: { name: side.name, text: side.text, path: null },
              extras:
                parsedSidecar && Object.keys(parsedSidecar.extras).length > 0
                  ? parsedSidecar.extras
                  : undefined,
            }
          : undefined;

        const targetFolder = await folderForPath(segments);
        const res = await importFiles(
          [
            {
              uri: staged.file.uri,
              name,
              mediaType,
              mimeType: null,
              folderId: targetFolder,
              meta,
              dateTaken: parsedSidecar?.dateTaken ?? null,
            },
          ],
          (p) =>
            onProgress?.({ ...p, done: i, total, current: staged.path, phase: p.phase ?? 'encrypt' }),
          {
            deferEmbedding: opts?.deferEmbedding,
            shouldAbort: opts?.shouldAbort,
            memoryGate: opts?.memoryGate,
          }
        );
        summary.imported += res.imported;
        summary.skipped += res.skipped;
        summary.failed += res.failed;
        // Record for resume bookkeeping only once the item is really in the vault.
        if (res.imported > 0) opts?.onEntryImported?.(staged.path);
        await yieldToUI();
      } catch (e) {
        if (e instanceof ImportAbortedError) throw e;
        console.warn('Zip entry failed', staged.path, e);
        summary.failed++;
      } finally {
        try {
          if (staged.file.exists) staged.file.delete();
        } catch {}
      }
    }

    onProgress?.({ done: total, total, current: '', phase: 'encrypt' });
    return summary;
  } finally {
    if (zipDir.exists) zipDir.delete();
  }
}

/** Resolves an item's media file inside the vault. */
export function mediaFileFor(item: VaultItem): File {
  return new File(vaultFilesDir, item.file_path);
}

/** Resolves an item's thumbnail (or null when it has none). */
export function thumbFileFor(item: VaultItem): File | null {
  return item.thumb_path ? new File(vaultThumbsDir, item.thumb_path) : null;
}


/**
 * One-time migration: vault files created before the plain-storage change are
 * AES-GCM encrypted; decrypt them in place (ciphertext -> original bytes).
 * Gated by PRAGMA user_version so it runs exactly once.
 */
export async function migrateEncryptedFilesToPlain(): Promise<void> {
  const { getDb } = await import('./db');
  const db = await getDb();
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if ((row?.user_version ?? 0) >= 4) return;

  const key = await getMasterKey();
  const items = await db.getAllAsync<VaultItem>(
    'SELECT id, file_path, thumb_path FROM items'
  );
  const tmpDir = new Directory(Paths.cache, 'migration');
  if (tmpDir.exists) tmpDir.delete();
  tmpDir.create();

  for (const item of items) {
    try {
      // media
      const enc = new File(vaultFilesDir, item.file_path);
      if (enc.exists) {
        const tmp = new File(tmpDir, item.file_path);
        await decryptFileTo(enc, tmp, key);
        enc.delete();
        tmp.move(enc);
      }
      // thumb
      if (item.thumb_path) {
        const thumbEnc = new File(vaultThumbsDir, item.thumb_path);
        if (thumbEnc.exists) {
          const plain = decryptBytes(await thumbEnc.bytes(), key);
          const plainPath = item.thumb_path.replace(/\.enc$/, '.jpg');
          const thumbPlain = new File(vaultThumbsDir, plainPath);
          if (thumbPlain.exists) thumbPlain.delete();
          await thumbPlain.write(plain);
          thumbEnc.delete();
          await db.runAsync('UPDATE items SET thumb_path = ? WHERE id = ?', [plainPath, item.id]);
        }
      }
    } catch (e) {
      console.warn('migration failed for', item.id, e);
    }
  }
  if (tmpDir.exists) tmpDir.delete();
  await db.execAsync('PRAGMA user_version = 4');
}

/** Delete vault files + cache entries for the given items. Rows are deleted by the caller. */
export async function deleteItemFiles(items: VaultItem[]): Promise<void> {
  for (const item of items) {
    try {
      const f = mediaFileFor(item);
      if (f.exists) f.delete();
    } catch {}
    const thumb = thumbFileFor(item);
    if (thumb) {
      try {
        if (thumb.exists) thumb.delete();
      } catch {}
    }
    const sidePath = parseFileMeta(item.meta_json)?.sidecar?.path;
    if (sidePath) {
      try {
        const sf = new File(vaultFilesDir, sidePath);
        if (sf.exists) sf.delete();
      } catch {}
    }
    // The preserved 2× enhanced version must not outlive its item.
    try {
      const enh = new File(vaultEnhancedDir, `${item.id}.x2.jpg`);
      if (enh.exists) enh.delete();
    } catch {}
    // The 1.4.2 derived (transcoded/adjusted) copy goes with its item too.
    try {
      const adj = new File(vaultDerivedDir, `${item.id}.adj.mp4`);
      if (adj.exists) adj.delete();
    } catch {}
  }
}

/**
 * Best-effort removal of the entire OS app cache. Nothing durable lives in
 * `Paths.cache` (queued import archives were moved to the documents dir
 * precisely because Android may clear cache at will), while vault-derived
 * decrypted artifacts DO accumulate there: the ~1 GB native image cache,
 * image-manipulator/transcode temps, zip staging, backup staging and
 * downloaded update APKs. A vault wipe must not leave any of it behind —
 * clearing only the zip/stories work dirs left Storage's "Other cache"
 * showing ~1 GB of (decrypted) vault imagery after the vault was deleted.
 * Everything here regenerates or re-downloads on demand.
 */
function clearWorkCaches(): void {
  try {
    const cache = new Directory(Paths.cache);
    if (!cache.exists) return;
    for (const child of cache.list()) {
      try {
        child.delete();
      } catch {}
    }
  } catch {}
}

/**
 * Nuclear option: remove every vault file + row + decrypted cache.
 *
 * Order matters (1.4.4): the old procedure listed up to ~9k items and
 * unlinked files one by one *before* touching the DB, so a stall in its
 * first DB reads (shared SQLCipher connection queued behind background
 * work) left "Deleting vault…" spinning forever with nothing deleted and
 * the gallery unchanged. Now: cancel background writers, clear all rows
 * in DB transactions and notify the UI immediately (`onDbCleared`), then
 * delete the whole vault directory recursively — no per-item loop, no
 * per-item list query. Every step is diag-logged so a future hang is
 * pinpointable from the saved log.
 */
export async function wipeVault(onDbCleared?: () => void): Promise<void> {
  const { diag, diagSpan } = await import('./diag-log');
  await diagSpan('wipe', 'vault wipe', undefined, async () => {
    try {
      (await import('./embeddings')).cancelBackfill();
    } catch {}
    try {
      await (await import('./upscale-queue')).cancelAllJobs();
    } catch {}
    try {
      const iq = await import('./import-queue');
      for (const job of iq.useImportQueueStore.getState().jobs) {
        if (job.status === 'queued' || job.status === 'running') {
          await iq.cancelJob(job.id).catch(() => {});
        }
      }
    } catch {}
    diag.info('wipe', 'background writers cancelled');

    const { clearAllItems, clearDerivedState } = await import('./db');
    await clearDerivedState();
    diag.info('wipe', 'derived state cleared');
    await clearAllItems();
    diag.info('wipe', 'items cleared');
    onDbCleared?.();

    clearWorkCaches();
    diag.info('wipe', 'app cache cleared');
    if (vaultDir.exists) {
      try {
        vaultDir.delete();
      } catch (e) {
        diag.warn('wipe', `vaultDir delete failed: ${String(e)}`);
      }
    }
    ensureVaultDirs();
    diag.info('wipe', 'vault dir recreated');
  });
}

export function vaultSizeBytes(): number {
  try {
    return vaultDir.exists ? (vaultDir.size ?? 0) : 0;
  } catch {
    return 0;
  }
}
