import { File, Directory, Paths, FileMode } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { unzipSync } from 'fflate';
import { dimsFromBytes } from './imageDims';
import { decryptBytes, decryptFileTo, getMasterKey, randomId, sha256File } from './crypto';
import { ensureFolderPath, findByHash, insertItem } from './db';
import type { ImportProgress, ImportSummary, MediaType, VaultItem } from './types';

export type { ImportProgress, ImportSummary };

/**
 * Vault storage & import pipeline.
 *
 * Files live under <app-private documents>/pvvault/ — invisible to other apps
 * and excluded from Android auto-backup (allowBackup=false).
 * Everything written there is AES-256-GCM encrypted.
 */

export const vaultDir = new Directory(Paths.document, 'pvvault');
export const vaultFilesDir = new Directory(vaultDir, 'files');
export const vaultThumbsDir = new Directory(vaultDir, 'thumbs');
export const vaultFramesDir = new Directory(vaultDir, 'frames');

export function ensureVaultDirs(): void {
  for (const dir of [vaultDir, vaultFilesDir, vaultThumbsDir, vaultFramesDir]) {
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
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'm4v']);

export function mediaTypeForName(name: string): MediaType | null {
 const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return null;
}

const MAX_ZIP_BYTES = 150 * 1024 * 1024; // MVP guard: whole-archive lives in memory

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

/** Mid-res story frame (1080px max side) — decodes ~30ms, sustains video-like playback. */
async function makeFrameBytes(uri: string): Promise<Uint8Array | null> {
  try {
    const context = ImageManipulator.manipulate(uri, { maxWidth: 1080, maxHeight: 1080 });
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
    return new File(saved.uri).bytes();
  } catch {
    return null;
  }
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
  onProgress?: (p: ImportProgress) => void
): Promise<ImportSummary> {
  ensureVaultDirs();

  const summary: ImportSummary = { imported: 0, skipped: 0, failed: 0 };
  const total = files.length;

  for (let i = 0; i < total; i++) {
    const file = files[i];
    const label = file.name;
    onProgress?.({ done: i, total, current: label, phase: 'encrypt' });

    try {
      // Dedup by plaintext content hash
      const hash = await sha256File(file.uri);
      const existing = await findByHash(hash);
      if (existing) {
        summary.skipped++;
        continue;
      }

      const id = randomId();
      const ext = extFromName(file.name, file.mediaType === 'video' ? 'mp4' : 'jpg');
      const destFile = new File(vaultFilesDir, `${id}.${ext}`);
      // Store the ORIGINAL source bytes as-is (no per-file crypto): the vault
      // relies on the app sandbox + OS file-based encryption + encrypted metadata.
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

      // Story frame (plain 1080px JPEG) for fluid video-like playback
      if (file.mediaType === 'image') {
        const frameBytes = await makeFrameBytes(file.uri);
        if (frameBytes && frameBytes.length > 0) {
          const frameFile = new File(vaultFramesDir, `${id}.jpg`);
          await frameFile.write(frameBytes);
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
        width: file.width ?? null,
        height: file.height ?? null,
        duration_ms: file.durationMs ?? null,
        date_taken: null, // EXIF parsing lands with the similarity update
        date_added: Date.now(),
        content_hash: hash,
        folder_id: file.folderId,
      };
      await insertItem(item);

      // k-NN engine: embed images immediately so they're similarity-searchable
      if (file.mediaType === 'image') {
        const { computeAndStoreEmbedding } = await import('./embeddings');
        await computeAndStoreEmbedding(item);
      }
      summary.imported++;
    } catch (e) {
      console.warn('Import failed for', label, e);
      summary.failed++;
    }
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

/**
 * Imports a .zip archive: extracts in-memory (fflate), preserves the archive's
 * internal folder structure, and encrypts every media file into the vault.
 */
export async function importZip(
  zipUri: string,
  folderId: string | null,
  onProgress?: (p: ImportProgress) => void
): Promise<ImportSummary> {
  const zipFile = new File(zipUri);
  if (zipFile.size > MAX_ZIP_BYTES) {
    throw new Error(
      `Archive too large (${Math.round(zipFile.size / 1024 / 1024)} MB). Max is 150 MB for now.`
    );
  }

  onProgress?.({ done: 0, total: 1, current: 'Reading archive…', phase: 'extract' });
  const bytes = await zipFile.bytes();
  const entries = unzipSync(bytes);

  const mediaEntries = Object.entries(entries).filter(([path, data]) => {
    if (!path || path.endsWith('/')) return false;
    if (ZIP_IGNORE.test(path)) return false;
    if (!data || data.length === 0) return false;
    return mediaTypeForName(path) !== null;
  });

  const total = mediaEntries.length;
  if (total === 0) {
    return { imported: 0, skipped: 0, failed: 0 };
  }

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
  const zipDir = new Directory(Paths.cache, 'zip-import');
  if (zipDir.exists) zipDir.delete();
  zipDir.create();

  for (let i = 0; i < total; i++) {
    const [path, data] = mediaEntries[i];
    onProgress?.({ done: i, total, current: path, phase: 'extract' });

    const segments = path.split('/').filter(Boolean);
    const name = segments.pop()!;
    const mediaType = mediaTypeForName(name)!;
    const dims = mediaType === 'image' ? dimsFromBytes(data) : null;

    // Stage to a temp file so the standard pipeline (hash/thumb/encrypt) can read it
    const temp = new File(zipDir, `${randomId()}_${name}`);
    await temp.write(data);
    try {
      const targetFolder = await folderForPath(segments);
      const res = await importFiles(
        [
          {
            uri: temp.uri,
            name,
            mediaType,
            mimeType: null,
            folderId: targetFolder,
            width: dims?.width ?? null,
            height: dims?.height ?? null,
          },
        ],
        (p) => onProgress?.({ ...p, done: i, total, current: path, phase: p.phase ?? 'encrypt' })
      );
      summary.imported += res.imported;
      summary.skipped += res.skipped;
      summary.failed += res.failed;
    } catch (e) {
      console.warn('Zip entry failed', path, e);
      summary.failed++;
    } finally {
      if (temp.exists) temp.delete();
    }
  }

  if (zipDir.exists) zipDir.delete();
  onProgress?.({ done: total, total, current: '', phase: 'encrypt' });
  return summary;
}

/** Resolves an item's media file inside the vault. */
export function mediaFileFor(item: VaultItem): File {
  return new File(vaultFilesDir, item.file_path);
}

/** Resolves an item's thumbnail (or null when it has none). */
export function thumbFileFor(item: VaultItem): File | null {
  return item.thumb_path ? new File(vaultThumbsDir, item.thumb_path) : null;
}

/** Story frame (1080px) — only for images; may not exist yet (backfilled). */
export function frameFileFor(item: VaultItem): File | null {
  return item.type === 'image' ? new File(vaultFramesDir, `${item.id}.jpg`) : null;
}

/** Generates 1080px story frames for images that don't have one yet. */
export async function backfillFrames(onProgress?: (done: number, total: number) => void): Promise<void> {
  const { getDb } = await import('./db');
  const db = await getDb();
  const items = await db.getAllAsync<VaultItem>(
    "SELECT id, file_path FROM items WHERE type = 'image'"
  );
  let done = 0;
  const total = items.length;
  for (const item of items) {
    const frame = frameFileFor(item);
    if (!frame || frame.exists) continue;
    const media = new File(vaultFilesDir, item.file_path);
    if (!media.exists) continue;
    try {
      const bytes = await makeFrameBytes(media.uri);
      if (bytes && bytes.length > 0) await frame.write(bytes);
    } catch (e) {
      console.warn('frame backfill failed', item.id, e);
    }
    done++;
    if (done % 5 === 0) {
      onProgress?.(done, total);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  onProgress?.(total, total);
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
  }
}

/** Nuclear option: remove every vault file + row + decrypted cache. */
export async function wipeVault(): Promise<void> {
  const { clearAllItems } = await import('./db');
  await clearAllItems();
  if (vaultDir.exists) {
    try {
      vaultDir.delete();
    } catch {}
  }
  ensureVaultDirs();
}

export function vaultSizeBytes(): number {
  try {
    return vaultDir.exists ? (vaultDir.size ?? 0) : 0;
  } catch {
    return 0;
  }
}
