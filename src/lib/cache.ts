import { Directory, File, Paths } from 'expo-file-system';

/**
 * Decrypted-file cache.
 *
 * Plaintext copies exist only here, inside the app's private cache dir.
 * The whole directory is wiped on app start and whenever the app goes to
 * the background, so decrypted media never lingers.
 */

export const cacheRoot = new Directory(Paths.cache, 'pvvault-decrypted');
const thumbsDir = new Directory(cacheRoot, 'thumbs');
const mediaDir = new Directory(cacheRoot, 'media');

export function ensureCacheDirs(): void {
  for (const dir of [cacheRoot, thumbsDir, mediaDir]) {
    if (!dir.exists) {
      try {
        dir.create();
      } catch {
        // already exists / race
      }
    }
  }
}

export async function wipeCache(): Promise<void> {
  if (cacheRoot.exists) {
    try {
      cacheRoot.delete();
    } catch {}
  }
  ensureCacheDirs();
}

export function thumbCacheFile(id: string): File {
  return new File(thumbsDir, `${id}.jpg`);
}

export function mediaCacheFile(id: string, ext: string): File {
  const safeExt = ext.startsWith('.') ? ext : ext ? `.${ext}` : '';
  return new File(mediaDir, `${id}${safeExt}`);
}

export function cacheSizeBytes(): number {
  try {
    return cacheRoot.exists ? (cacheRoot.size ?? 0) : 0;
  } catch {
    return 0;
  }
}
