import { Directory, File, Paths } from 'expo-file-system';
import { getSetting, setSetting, getStats } from './db';
import { vaultThumbsDir, vaultEnhancedDir, vaultStoryVideosDir } from './vault';
import { diag } from './diag-log';
import {
  cacheEntryLabel,
  parseCacheLimitBytes,
  planEviction,
  DEFAULT_CACHE_LIMIT_BYTES,
  isCacheLimitOption,
  type CacheEntry,
} from './storage-core';

export interface StorageUsage {
  /** Device free/total capacity in bytes (0 when unavailable). */
  freeBytes: number;
  totalBytes: number;
  imageCount: number;
  imageBytes: number;
  videoCount: number;
  videoBytes: number;
  /** Enhanced outputs (durable documents, not cache). */
  enhancedBytes: number;
  enhancedCount: number;
  /** Generated thumbnails (durable, regenerable — informational only). */
  thumbsBytes: number;
  /** Encoded story MP4s — regenerable cache. */
  storyCacheBytes: number;
  storyCacheCount: number;
  /** OS app cache directory (image cache, transcodes, temps) — regenerable. */
  otherCacheBytes: number;
  /** Top-level app-cache entries, largest first — each clearable separately. */
  otherCacheEntries: { name: string; label: string; bytes: number }[];
}

interface FileEntry extends CacheEntry {
  file: File;
}

/** Never delete files modified in the last minute (in-flight writes). */
const RECENT_GUARD_MS = 60_000;

function listFilesRecursive(dir: Directory, out: FileEntry[] = [], depth = 0): FileEntry[] {
  if (depth > 8) return out;
  try {
    if (!dir.exists) return out;
    for (const child of dir.list()) {
      if (child instanceof File) {
        out.push({
          file: child,
          name: child.name,
          size: child.size || 0,
          mtime: child.lastModified ?? 0,
        });
      } else if (child instanceof Directory) {
        listFilesRecursive(child, out, depth + 1);
      }
    }
  } catch {
    // Best-effort inventory: an unreadable subtree just doesn't count.
  }
  return out;
}

function sumBytes(entries: readonly FileEntry[]): number {
  return entries.reduce((sum, e) => sum + Math.max(0, e.size || 0), 0);
}

/**
 * Native recursive directory total — fast even over the ~1 GB image cache,
 * where walking every file in JS takes over a minute. Display sizes and the
 * enforcement budget check use this; only actual eviction/clear operations
 * enumerate files.
 */
function dirSize(dir: Directory): number {
  try {
    return dir.exists ? (dir.size ?? 0) : 0;
  } catch {
    return 0;
  }
}

function listStoryVideos(): FileEntry[] {
  try {
    if (!vaultStoryVideosDir.exists) return [];
    return vaultStoryVideosDir
      .list()
      .filter((e): e is File => e instanceof File && e.name.endsWith('.mp4'))
      .map((f) => ({ file: f, name: f.name, size: f.size || 0, mtime: f.lastModified ?? 0 }));
  } catch {
    return [];
  }
}

/** Sentinel entry name for loose top-level cache files (grouped as one row). */
export const LOOSE_CACHE_ENTRY = '__loose__';

interface OtherCacheEntryInfo {
  name: string;
  label: string;
  bytes: number;
}

/** Top-level cache breakdown: one row per directory, loose files grouped. */
function listOtherCacheEntries(): OtherCacheEntryInfo[] {
  const entries: OtherCacheEntryInfo[] = [];
  let looseBytes = 0;
  let looseCount = 0;
  try {
    if (!Paths.cache.exists) return entries;
    for (const child of Paths.cache.list()) {
      if (child instanceof Directory) {
        const bytes = dirSize(child);
        if (bytes > 0) entries.push({ name: child.name, label: cacheEntryLabel(child.name), bytes });
      } else if (child instanceof File) {
        looseBytes += child.size || 0;
        looseCount += 1;
      }
    }
  } catch {
    return entries;
  }
  if (looseBytes > 0) {
    entries.push({ name: LOOSE_CACHE_ENTRY, label: 'Temporary files', bytes: looseBytes });
  }
  void looseCount;
  return entries.sort((a, b) => b.bytes - a.bytes);
}

function diskSpace(): { freeBytes: number; totalBytes: number } {
  try {
    return {
      freeBytes: Paths.availableDiskSpace || 0,
      totalBytes: Paths.totalDiskSpace || 0,
    };
  } catch {
    return { freeBytes: 0, totalBytes: 0 };
  }
}

export async function getStorageUsage(): Promise<StorageUsage> {
  const stats = await getStats().catch(() => null);
  const story = listStoryVideos();
  const enhanced = listFilesRecursive(vaultEnhancedDir);
  const { freeBytes, totalBytes } = diskSpace();
  return {
    freeBytes,
    totalBytes,
    imageCount: stats?.images ?? 0,
    imageBytes: stats?.imageBytes ?? 0,
    videoCount: stats?.videos ?? 0,
    videoBytes: stats?.videoBytes ?? 0,
    enhancedBytes: dirSize(vaultEnhancedDir),
    enhancedCount: enhanced.length,
    thumbsBytes: dirSize(vaultThumbsDir),
    storyCacheBytes: sumBytes(story),
    storyCacheCount: story.length,
    otherCacheBytes: dirSize(Paths.cache),
    otherCacheEntries: listOtherCacheEntries(),
  };
}

// ---------- cache limit setting ----------

let cachedLimit: number | null = null;

export async function getCacheLimitBytes(): Promise<number> {
  if (cachedLimit == null) {
    cachedLimit = parseCacheLimitBytes(await getSetting('storage.cacheLimitBytes').catch(() => null));
  }
  return cachedLimit;
}

/** Synchronous peek for hot paths; falls back to the default before load. */
export function peekCacheLimitBytes(): number {
  return cachedLimit ?? DEFAULT_CACHE_LIMIT_BYTES;
}

export async function setCacheLimitBytes(bytes: number): Promise<void> {
  if (!isCacheLimitOption(bytes)) return;
  cachedLimit = bytes;
  await setSetting('storage.cacheLimitBytes', String(bytes));
}

// ---------- clearing ----------

function deleteEntries(entries: readonly FileEntry[]): number {
  let freed = 0;
  for (const entry of entries) {
    try {
      const size = entry.file.size || 0;
      if (entry.file.exists) entry.file.delete();
      freed += size;
    } catch {
      // Best-effort: locked/gone files are skipped.
    }
  }
  return freed;
}

/** Delete every encoded story short. Playback/export re-encodes on demand. */
export async function clearStoryCache(): Promise<number> {
  const freed = deleteEntries(listStoryVideos());
  diag.info('storage', 'story cache cleared', { freedBytes: freed });
  return freed;
}

/** Delete one top-level cache entry by name (or the loose-files group). */
export async function clearCacheEntry(name: string): Promise<number> {
  let freed = 0;
  try {
    if (!Paths.cache.exists) return 0;
    if (name === LOOSE_CACHE_ENTRY) {
      const now = Date.now();
      for (const child of Paths.cache.list()) {
        if (!(child instanceof File)) continue;
        if (now - (child.lastModified ?? 0) <= RECENT_GUARD_MS) continue;
        const size = child.size || 0;
        try {
          if (child.exists) child.delete();
          freed += size;
        } catch {}
      }
    } else {
      const child = Paths.cache.list().find((c) => c.name === name);
      if (child) {
        const size = child instanceof File ? child.size || 0 : dirSize(child);
        try {
          if (child.exists) child.delete();
          freed += size;
        } catch {}
      }
    }
  } catch {}
  diag.info('storage', 'cache entry cleared', { name, freedBytes: freed });
  return freed;
}

/** Delete the OS app-cache contents (skipping files written in the last minute). */
export async function clearOtherCache(): Promise<number> {
  const now = Date.now();
  const entries = listFilesRecursive(Paths.cache).filter((e) => now - (e.mtime || 0) > RECENT_GUARD_MS);
  const freed = deleteEntries(entries);
  diag.info('storage', 'other cache cleared', { freedBytes: freed });
  return freed;
}

// ---------- limit enforcement ----------

/**
 * Trim managed caches (other cache first — cheap to regenerate — then story
 * videos oldest-first) until their combined size fits the user's limit.
 * `keepStoryKey` protects the just-encoded story by its encoder key.
 * Originals and enhanced versions (durable documents) are never touched.
 */
export async function enforceCacheLimit(keepStoryKey?: string): Promise<{ freedBytes: number }> {
  const limit = await getCacheLimitBytes();
  if (limit <= 0) return { freedBytes: 0 };

  const now = Date.now();
  // Fast path: native totals first — only enumerate files when over budget.
  const otherTotal = dirSize(Paths.cache);
  const storyTotalNow = sumBytes(listStoryVideos());
  if (otherTotal + storyTotalNow <= limit) return { freedBytes: 0 };

  const otherEntries = listFilesRecursive(Paths.cache).filter(
    (e) => now - (e.mtime || 0) > RECENT_GUARD_MS,
  );
  const otherPlan = planEviction(otherEntries, limit);
  let freed = deleteEntries(otherPlan.remove as FileEntry[]);
  const otherRemaining = Math.max(0, otherTotal - freed);

  const storyEntries = listStoryVideos();
  const storyBudget = Math.max(0, limit - otherRemaining);
  const storyPlan = planEviction(storyEntries, storyBudget, keepStoryKey ? `${keepStoryKey}.mp4` : undefined);
  freed += deleteEntries(storyPlan.remove as FileEntry[]);

  if (freed > 0) {
    diag.info('storage', 'cache limit enforced', { limit, freedBytes: freed });
  }
  return { freedBytes: freed };
}
