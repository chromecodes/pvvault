import { decryptFileTo, getMasterKey } from './crypto';
import { mediaCacheFile } from './cache';
import { encryptedFileFor } from './vault';
import type { VaultItem } from './types';

/**
 * Shared decrypt-to-cache helper.
 * Plaintext copy is created in the private cache dir (wiped on background).
 * Used by the viewer and the embedding pipeline.
 */
export async function ensureDecryptedMedia(item: VaultItem): Promise<string | null> {
  try {
    const dest = mediaCacheFile(item.id, item.ext);
    if (!dest.exists) {
      const key = await getMasterKey();
      const enc = encryptedFileFor(item);
      await decryptFileTo(enc, dest, key);
    }
    return dest.uri;
  } catch (e) {
    console.warn('ensureDecryptedMedia failed', item.id, e);
    return null;
  }
}
