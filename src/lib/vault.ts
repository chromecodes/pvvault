import { File, Directory, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as VideoThumbnails from 'expo-video-thumbnails';
import {
  encryptBytes,
  encryptFileTo,
  getMasterKey,
  randomId,
  sha256File,
} from './crypto';
import { findByHash, insertItem } from './db';
import { cacheSizeBytes, ensureCacheDirs, wipeCache } from './cache';
import type { MediaType, VaultItem } from './types';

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

export function ensureVaultDirs(): void {
  for (const dir of [vaultDir, vaultFilesDir, vaultThumbsDir]) {
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
  }
}

export interface ImportProgress {
  done: number;
  total: number;
  current: string;
}

export interface ImportSummary {
  imported: number;
  skipped: number;
  failed: number;
}

function extFromAsset(asset: ImagePicker.ImagePickerAsset): string {
  const fromName = asset.fileName?.includes('.') ? asset.fileName.split('.').pop() : null;
  if (fromName && fromName.length <= 5) return fromName.toLowerCase();
  const mime = asset.mimeType ?? '';
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'video/mp4') return 'mp4';
  if (mime === 'video/webm') return 'webm';
  if (mime.startsWith('video/')) return mime.slice(6).replace(/[^a-z0-9]/g, '') || 'mp4';
  return asset.type === 'video' ? 'mp4' : 'jpg';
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

export async function importAssets(
  assets: ImagePicker.ImagePickerAsset[],
  onProgress?: (p: ImportProgress) => void
): Promise<ImportSummary> {
  const key = await getMasterKey();
  ensureVaultDirs();
  ensureCacheDirs();

  const summary: ImportSummary = { imported: 0, skipped: 0, failed: 0 };
  const total = assets.length;

  for (let i = 0; i < total; i++) {
    const asset = assets[i];
    const label = asset.fileName ?? 'media';
    onProgress?.({ done: i, total, current: label });

    const mediaType: MediaType | null =
      asset.type === 'video' ? 'video' : asset.type === 'image' ? 'image' : null;
    if (!mediaType) {
      summary.skipped++;
      continue;
    }

    try {
      // Dedup by plaintext content hash
      const hash = await sha256File(asset.uri);
      const existing = await findByHash(hash);
      if (existing) {
        summary.skipped++;
        continue;
      }

      const id = randomId();
      const ext = extFromAsset(asset);
      const encFile = new File(vaultFilesDir, `${id}.${ext}`);
      await encryptFileTo(asset.uri, encFile, key);

      // Thumbnail (encrypted too)
      const thumbBytes =
        mediaType === 'image'
          ? await makeImageThumbBytes(asset.uri)
          : await makeVideoThumbBytes(asset.uri, asset.duration ?? null);
      let thumbPath: string | null = null;
      if (thumbBytes && thumbBytes.length > 0) {
        const thumbFile = new File(vaultThumbsDir, `${id}.th.enc`);
        await thumbFile.write(await encryptBytes(thumbBytes, key));
        thumbPath = `${id}.th.enc`;
      }

      const item: VaultItem = {
        id,
        type: mediaType,
        name: asset.fileName ?? `${mediaType}-${id.slice(0, 8)}.${ext}`,
        file_path: `${id}.${ext}`,
        thumb_path: thumbPath,
        mime: asset.mimeType ?? null,
        ext,
        size: asset.fileSize ?? new File(asset.uri).size,
        width: asset.width || null,
        height: asset.height || null,
        duration_ms: asset.duration ?? null,
        date_taken: null, // EXIF parsing lands with the similarity update
        date_added: Date.now(),
        content_hash: hash,
      };
      await insertItem(item);

      // k-NN engine: embed images immediately so they're similarity-searchable
      if (mediaType === 'image') {
        const { computeAndStoreEmbedding } = await import('./embeddings');
        await computeAndStoreEmbedding(item);
      }
      summary.imported++;
    } catch (e) {
      console.warn('Import failed for', label, e);
      summary.failed++;
    }
  }

  onProgress?.({ done: total, total, current: '' });
  return summary;
}

/** Resolves an item's encrypted file against the correct vault subdirectory. */
export function encryptedFileFor(item: VaultItem): File {
  return new File(vaultFilesDir, item.file_path);
}

/** Resolves an item's encrypted thumbnail (or null when it has none). */
export function encryptedThumbFor(item: VaultItem): File | null {
  return item.thumb_path ? new File(vaultThumbsDir, item.thumb_path) : null;
}

/** Delete vault files + cache entries for the given items. Rows are deleted by the caller. */
export async function deleteItemFiles(items: VaultItem[]): Promise<void> {
  for (const item of items) {
    try {
      const enc = encryptedFileFor(item);
      if (enc.exists) enc.delete();
    } catch {}
    const thumb = encryptedThumbFor(item);
    if (thumb) {
      try {
        if (thumb.exists) thumb.delete();
      } catch {}
    }
  }
  // Simplest correct cache policy: drop all decrypted copies.
  await wipeCache();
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
  await wipeCache();
  ensureVaultDirs();
}

export function vaultSizeBytes(): number {
  try {
    return vaultDir.exists ? (vaultDir.size ?? 0) : 0;
  } catch {
    return 0;
  }
}

export function decryptedCacheSize(): number {
  return cacheSizeBytes();
}
