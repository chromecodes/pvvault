import { Directory, File, Paths } from 'expo-file-system';
import * as ExpoCrypto from 'expo-crypto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decryptBytes, deriveKeyFromPassphrase, encryptBytes } from './crypto';
import { dumpBackupData, restoreBackupData } from './db';
import { parseFileMeta } from './metadata';
import { upscaledFileFor } from './upscale';
import { ensureVaultDirs, vaultEnhancedDir, vaultFilesDir, vaultThumbsDir } from './vault';
import type { VaultBackupData } from './types';

/**
 * Passphrase-encrypted vault backup.
 *
 * Layout: `PVVLT1` | salt(16) | AES-256-GCM(zip)   where the zip holds
 * `backup.json` + every media/thumbnail/sidecar file under files/, thumbs/, meta/,
 * plus preserved 2× enhanced versions under enhanced/.
 * The whole archive is built in memory — guarded to a sane size for v1.
 */

const MAGIC = new Uint8Array([0x50, 0x56, 0x56, 0x4c, 0x54, 0x31]); // "PVVLT1"
const SALT_LEN = 16;
const MAX_BACKUP_BYTES = 600 * 1024 * 1024;

const backupDir = new Directory(Paths.cache, 'backup');

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export async function exportVaultBackup(passphrase: string): Promise<string> {
  ensureVaultDirs();
  const data = await dumpBackupData();
  // Guard covers originals + preserved enhanced versions (both held in RAM
  // while the zip is built).
  const totalBytes =
    data.items.reduce((n, i) => n + (i.size || 0), 0) +
    data.items.reduce((n, i) => {
      try {
        const enh = upscaledFileFor(i.id);
        return n + (enh.exists ? enh.size : 0);
      } catch {
        return n;
      }
    }, 0);
  if (totalBytes > MAX_BACKUP_BYTES) {
    throw new Error('Vault is too large for a single backup file');
  }

  const entries: Record<string, Uint8Array> = {
    'backup.json': strToU8(JSON.stringify(data)),
  };
  for (const item of data.items) {
    const media = new File(vaultFilesDir, item.file_path);
    if (media.exists) entries[`files/${item.file_path}`] = await media.bytes();
    if (item.thumb_path) {
      const thumb = new File(vaultThumbsDir, item.thumb_path);
      if (thumb.exists) entries[`thumbs/${item.thumb_path}`] = await thumb.bytes();
    }
    const sidePath = parseFileMeta(item.meta_json)?.sidecar?.path;
    if (sidePath) {
      const side = new File(vaultFilesDir, sidePath);
      if (side.exists) entries[`meta/${sidePath}`] = await side.bytes();
    }
    const enhanced = upscaledFileFor(item.id);
    if (enhanced.exists) entries[`enhanced/${item.id}.x2.jpg`] = await enhanced.bytes();
  }

  // media is already compressed — store (level 0) to keep it fast.
  const zip = zipSync(entries, { level: 0 });
  const salt = new Uint8Array(await ExpoCrypto.getRandomBytesAsync(SALT_LEN));
  const key = deriveKeyFromPassphrase(passphrase, salt);
  const payload = await encryptBytes(zip, key);

  if (!backupDir.exists) backupDir.create();
  const name = `PVVault-backup-${new Date().toISOString().slice(0, 10)}.pvvault`;
  const out = new File(backupDir, name);
  if (out.exists) out.delete();
  await out.write(concat([MAGIC, salt, payload]));
  return out.uri;
}

/** Restores a backup over the current vault. Returns the number of items restored. */
export async function restoreVaultBackup(uri: string, passphrase: string): Promise<number> {
  const file = new File(uri);
  if (!file.exists) throw new Error('Backup file not found');
  if ((file.size ?? 0) > MAX_BACKUP_BYTES * 2) throw new Error('Backup file is too large');

  const bytes = await file.bytes();
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC[i]) throw new Error('Not a PVVault backup file');
  }
  const salt = bytes.slice(MAGIC.length, MAGIC.length + SALT_LEN);
  const payload = bytes.slice(MAGIC.length + SALT_LEN);
  const key = deriveKeyFromPassphrase(passphrase, salt);

  let zip: Uint8Array;
  try {
    zip = decryptBytes(payload, key);
  } catch {
    throw new Error('Wrong passphrase or corrupted backup');
  }
  const entries = unzipSync(zip);
  const manifest = entries['backup.json'];
  if (!manifest) throw new Error('Backup is missing its manifest');
  const data = JSON.parse(strFromU8(manifest)) as VaultBackupData;

  ensureVaultDirs();
  for (const item of data.items ?? []) {
    const media = entries[`files/${item.file_path}`];
    if (media) {
      const dest = new File(vaultFilesDir, item.file_path);
      if (dest.exists) dest.delete();
      await dest.write(media);
    }
    if (item.thumb_path) {
      const thumb = entries[`thumbs/${item.thumb_path}`];
      if (thumb) {
        const dest = new File(vaultThumbsDir, item.thumb_path);
        if (dest.exists) dest.delete();
        await dest.write(thumb);
      }
    }
    const sidePath = parseFileMeta(item.meta_json)?.sidecar?.path;
    if (sidePath) {
      const side = entries[`meta/${sidePath}`];
      if (side) {
        const dest = new File(vaultFilesDir, sidePath);
        if (dest.exists) dest.delete();
        await dest.write(side);
      }
    }
    const enhanced = entries[`enhanced/${item.id}.x2.jpg`];
    if (enhanced) {
      const dest = new File(vaultEnhancedDir, `${item.id}.x2.jpg`);
      if (dest.exists) dest.delete();
      await dest.write(enhanced);
    }
  }

  return restoreBackupData(data);
}

export const BACKUP_MIME = 'application/octet-stream';
