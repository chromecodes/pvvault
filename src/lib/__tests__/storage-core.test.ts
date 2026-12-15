import { describe, expect, it } from 'vitest';
import {
  CACHE_LIMIT_OPTIONS,
  DEFAULT_CACHE_LIMIT_BYTES,
  cacheEntryLabel,
  formatBytes,
  parseCacheLimitBytes,
  planEviction,
  type CacheEntry,
} from '../storage-core';

describe('formatBytes', () => {
  it('formats binary units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.5 GB');
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
  });
});

describe('cacheEntryLabel', () => {
  it('maps known cache directories to friendly labels', () => {
    expect(cacheEntryLabel('image_manager_disk_cache')).toBe('Image cache');
    expect(cacheEntryLabel('glide-cache')).toBe('Image cache');
    expect(cacheEntryLabel('indexing_temp')).toBe('Indexing cache');
    expect(cacheEntryLabel('search_index')).toBe('Indexing cache');
    expect(cacheEntryLabel('settings_cache')).toBe('Settings cache');
    expect(cacheEntryLabel('http-cache')).toBe('Http cache');
    expect(cacheEntryLabel('updates')).toBe('Update cache');
    expect(cacheEntryLabel('manifest_tmp123')).toBe('Temporary files');
    expect(cacheEntryLabel('random_file.jpg')).toBe('random_file.jpg');
  });
});

describe('parseCacheLimitBytes', () => {
  it('defaults to 2 GB for missing/invalid values', () => {
    expect(parseCacheLimitBytes(null)).toBe(DEFAULT_CACHE_LIMIT_BYTES);
    expect(parseCacheLimitBytes(undefined)).toBe(DEFAULT_CACHE_LIMIT_BYTES);
    expect(parseCacheLimitBytes('nonsense')).toBe(DEFAULT_CACHE_LIMIT_BYTES);
    expect(parseCacheLimitBytes('12345')).toBe(DEFAULT_CACHE_LIMIT_BYTES);
    expect(parseCacheLimitBytes('-5')).toBe(DEFAULT_CACHE_LIMIT_BYTES);
  });

  it('accepts every offered option including 0 = unlimited', () => {
    for (const option of CACHE_LIMIT_OPTIONS) {
      expect(parseCacheLimitBytes(String(option.bytes))).toBe(option.bytes);
    }
    expect(parseCacheLimitBytes('0')).toBe(0);
  });
});

describe('planEviction', () => {
  const entries: CacheEntry[] = [
    { name: 'newest.mp4', size: 100, mtime: 3000 },
    { name: 'oldest.mp4', size: 100, mtime: 1000 },
    { name: 'middle.mp4', size: 100, mtime: 2000 },
  ];

  it('evicts oldest first until within budget', () => {
    const plan = planEviction(entries, 100);
    expect(plan.remove.map((e) => e.name)).toEqual(['oldest.mp4', 'middle.mp4']);
    expect(plan.freedBytes).toBe(200);
    expect(plan.remainingBytes).toBe(100);
  });

  it('never evicts the kept entry', () => {
    const plan = planEviction(entries, 100, 'oldest.mp4');
    expect(plan.remove.map((e) => e.name)).toEqual(['middle.mp4', 'newest.mp4']);
    expect(plan.remainingBytes).toBe(100);
  });

  it('is a no-op under budget or when unlimited', () => {
    expect(planEviction(entries, 300).remove).toEqual([]);
    expect(planEviction(entries, 0).remove).toEqual([]);
    expect(planEviction([], 0)).toEqual({ remove: [], freedBytes: 0, remainingBytes: 0 });
  });

  it('can evict everything except the kept entry when the budget is tiny', () => {
    const plan = planEviction(entries, 1, 'newest.mp4');
    expect(plan.remove.map((e) => e.name)).toEqual(['oldest.mp4', 'middle.mp4']);
    expect(plan.remainingBytes).toBe(100);
  });
});
