import QuickCrypto from 'react-native-quick-crypto';
import * as SecureStore from 'expo-secure-store';
import * as ExpoCrypto from 'expo-crypto';
import { File, FileMode } from 'expo-file-system';
import { Buffer } from 'buffer';

/**
 * Vault crypto core.
 *
 * - One 256-bit master key, generated on first launch, stored via expo-secure-store
 *   (on Android: SharedPreferences encrypted with the hardware-backed Keystore).
 * - Every vault file: AES-256-GCM, per-file random 12-byte IV.
 * - On-disk layout: [IV (12 bytes)][ciphertext][GCM auth tag (16 bytes)]
 * - Large files are streamed through cipher/decipher in 1 MiB chunks via
 *   FileHandle (random-access reads/writes, no full-file buffering).
 */

const MASTER_KEY_NAME = 'pvvault.master.v1';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const CHUNK_SIZE = 1024 * 1024; // 1 MiB

let masterKeyPromise: Promise<Uint8Array> | null = null;

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

// quick-crypto's Buffer type differs from the 'buffer' package only at the type level.
// Runtime accepts both; cast through `any` at the module boundary.
const toBuf = (u: Uint8Array): any => Buffer.from(u);

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function getMasterKey(): Promise<Uint8Array> {
  if (!masterKeyPromise) {
    masterKeyPromise = (async () => {
      let hex = await SecureStore.getItemAsync(MASTER_KEY_NAME);
      if (!hex || hex.length !== 64) {
        const raw = await ExpoCrypto.getRandomBytesAsync(32);
        hex = toHex(raw);
        await SecureStore.setItemAsync(MASTER_KEY_NAME, hex);
      }
      return fromHex(hex);
    })();
  }
  return masterKeyPromise;
}

export function randomId(): string {
  return ExpoCrypto.randomUUID();
}

export async function sha256File(uri: string): Promise<string> {
  const file = new File(uri);
  const handle = file.open(FileMode.ReadOnly);
  try {
    const hash = QuickCrypto.createHash('sha256');
    while ((handle.offset ?? 0) < (handle.size ?? 0)) {
      const chunk = await handle.readBytes(CHUNK_SIZE);
      if (chunk.length === 0) break;
      hash.update(Buffer.from(chunk));
    }
    return hash.digest('hex');
  } finally {
    handle.close();
  }
}

/** Stream-encrypt `srcUri` into `dest` (created/truncated). Returns plaintext size. */
export async function encryptFileTo(srcUri: string, dest: File, key: Uint8Array): Promise<number> {
  const src = new File(srcUri);
  if (!src.exists) throw new Error(`Source missing: ${srcUri}`);
  const iv = new Uint8Array(await ExpoCrypto.getRandomBytesAsync(IV_LENGTH));

  if (dest.exists) dest.delete();
  dest.create();

  const inHandle = src.open(FileMode.ReadOnly);
  const outHandle = dest.open(FileMode.WriteOnly);
  try {
    await outHandle.writeBytes(iv);
    const cipher = QuickCrypto.createCipheriv('aes-256-gcm', toBuf(key), toBuf(iv));
    while ((inHandle.offset ?? 0) < (inHandle.size ?? 0)) {
      const chunk = await inHandle.readBytes(CHUNK_SIZE);
      if (chunk.length === 0) break;
      const enc = cipher.update(Buffer.from(chunk));
      if (enc.length > 0) await outHandle.writeBytes(enc);
    }
    const fin = cipher.final();
    if (fin.length > 0) await outHandle.writeBytes(fin);
    await outHandle.writeBytes(cipher.getAuthTag());
    return src.size;
  } finally {
    inHandle.close();
    outHandle.close();
  }
}

/** Stream-decrypt `src` into `dest` (created/truncated). Throws if auth tag invalid. */
export async function decryptFileTo(src: File, dest: File, key: Uint8Array): Promise<void> {
  if (!src.exists) throw new Error(`Encrypted file missing: ${src.uri}`);
  const inHandle = src.open(FileMode.ReadOnly);
  try {
    const total = inHandle.size ?? 0;
    if (total < IV_LENGTH + TAG_LENGTH) throw new Error('Encrypted file truncated');
    const iv = await inHandle.readBytes(IV_LENGTH);
    const decipher = QuickCrypto.createDecipheriv('aes-256-gcm', toBuf(key), toBuf(iv));
    let remaining = total - IV_LENGTH - TAG_LENGTH;

    if (dest.exists) dest.delete();
    dest.create();
    const outHandle = dest.open(FileMode.WriteOnly);
    try {
      while (remaining > 0) {
        const want = Math.min(CHUNK_SIZE, remaining);
        const chunk = await inHandle.readBytes(want);
        if (chunk.length === 0) throw new Error('Unexpected end of encrypted file');
        remaining -= chunk.length;
        const dec = decipher.update(Buffer.from(chunk));
        if (dec.length > 0) await outHandle.writeBytes(dec);
      }
      const tag = await inHandle.readBytes(TAG_LENGTH);
      decipher.setAuthTag(toBuf(tag));
      const fin = decipher.final(); // throws on tag mismatch (wrong key / corruption)
      if (fin.length > 0) await outHandle.writeBytes(fin);
    } finally {
      outHandle.close();
    }
  } finally {
    inHandle.close();
  }
}

/** Encrypt a small in-memory payload (thumbnails). */
export async function encryptBytes(bytes: Uint8Array, key: Uint8Array): Promise<Uint8Array> {
  const iv = new Uint8Array(await ExpoCrypto.getRandomBytesAsync(IV_LENGTH));
  const cipher = QuickCrypto.createCipheriv('aes-256-gcm', toBuf(key), toBuf(iv));
  const enc = Buffer.concat([cipher.update(Buffer.from(bytes)), cipher.final()]);
  return Buffer.concat([Buffer.from(iv), enc, cipher.getAuthTag()]);
}

/** Derive a 256-bit key from a passphrase (scrypt) for user backups. */
export function deriveKeyFromPassphrase(passphrase: string, salt: Uint8Array): Uint8Array {
  const key = QuickCrypto.scryptSync(Buffer.from(passphrase, 'utf8'), Buffer.from(salt), 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return new Uint8Array(key);
}

/** Decrypt a small in-memory payload. Throws on auth failure. */
export function decryptBytes(payload: Uint8Array, key: Uint8Array): Uint8Array {
  if (payload.length < IV_LENGTH + TAG_LENGTH) throw new Error('Payload truncated');
  const iv = payload.slice(0, IV_LENGTH);
  const tag = payload.slice(payload.length - TAG_LENGTH);
  const body = payload.slice(IV_LENGTH, payload.length - TAG_LENGTH);
  const decipher = QuickCrypto.createDecipheriv('aes-256-gcm', toBuf(key), toBuf(iv));
  decipher.setAuthTag(toBuf(tag));
  const dec = Buffer.concat([decipher.update(Buffer.from(body)), decipher.final()]);
  return dec;
}
