/**
 * Pure logic for the Storage settings screen: byte formatting, cache-limit
 * parsing, and oldest-first eviction planning. No RN/Expo imports — the
 * filesystem layer lives in `storage-usage.ts`.
 */

export const CACHE_LIMIT_OPTIONS: readonly { bytes: number; label: string }[] = [
  { bytes: 256 * 1024 * 1024, label: '256 MB' },
  { bytes: 512 * 1024 * 1024, label: '512 MB' },
  { bytes: 1024 * 1024 * 1024, label: '1 GB' },
  { bytes: 2 * 1024 * 1024 * 1024, label: '2 GB' },
  { bytes: 0, label: 'Unlimited' },
];

/** Default managed-cache budget (story videos + other cache combined). */
export const DEFAULT_CACHE_LIMIT_BYTES = 2 * 1024 * 1024 * 1024;

/** Parse a stored limit; unknown/invalid values fall back to the default. 0 = unlimited. */
export function parseCacheLimitBytes(raw: string | null | undefined): number {
  if (raw == null) return DEFAULT_CACHE_LIMIT_BYTES;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_CACHE_LIMIT_BYTES;
  if (CACHE_LIMIT_OPTIONS.some((o) => o.bytes === value)) return value;
  return DEFAULT_CACHE_LIMIT_BYTES;
}

export function isCacheLimitOption(bytes: number): boolean {
  return CACHE_LIMIT_OPTIONS.some((o) => o.bytes === bytes);
}

/** Human-readable byte size (binary units, 1 decimal above B). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i++) {
    value /= 1024;
    unit = units[i];
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

/** Friendly label for a top-level app-cache entry, by folder/file name. */
export function cacheEntryLabel(name: string): string {
  const n = name.toLowerCase();
  if (/image|glide|fresco|coil|bitmap/.test(n)) return 'Image cache';
  if (/index|search|embedding|fts|similar/.test(n)) return 'Indexing cache';
  if (/setting|preference|config/.test(n)) return 'Settings cache';
  if (/http/.test(n)) return 'Http cache';
  if (/update|ota/.test(n)) return 'Update cache';
  if (/diagnost|log|share/.test(n)) return 'Diagnostics & shares';
  if (/temp|tmp|manipulator|transcode/.test(n)) return 'Temporary files';
  if (/story|stories/.test(n)) return 'Story cache';
  if (/model|tflite|onnx|mlkit/.test(n)) return 'Model data';
  return name;
}

export interface CacheEntry {
  /** File name (story eviction keys off the `.mp4` name). */
  name: string;
  size: number;
  /** Last-modified epoch ms (0 when unknown — treated as oldest). */
  mtime: number;
}

export interface EvictionPlan {
  /** Entries to delete, oldest first. */
  remove: CacheEntry[];
  /** Bytes freed by the plan. */
  freedBytes: number;
  /** Bytes remaining after the plan. */
  remainingBytes: number;
}

/**
 * Plan oldest-first eviction until `entries` fit within `maxBytes`.
 * `keepName` (e.g. the just-encoded story video) is never evicted.
 * `maxBytes <= 0` means unlimited — never evict.
 */
export function planEviction(
  entries: readonly CacheEntry[],
  maxBytes: number,
  keepName?: string,
): EvictionPlan {
  const total = entries.reduce((sum, e) => sum + Math.max(0, e.size || 0), 0);
  if (maxBytes <= 0 || total <= maxBytes) {
    return { remove: [], freedBytes: 0, remainingBytes: total };
  }
  const sorted = [...entries].sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
  const remove: CacheEntry[] = [];
  let remaining = total;
  for (const entry of sorted) {
    if (remaining <= maxBytes) break;
    if (keepName && entry.name === keepName) continue;
    remove.push(entry);
    remaining -= Math.max(0, entry.size || 0);
  }
  return { remove, freedBytes: total - remaining, remainingBytes: remaining };
}
