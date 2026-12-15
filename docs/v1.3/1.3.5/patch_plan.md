# Patch plan — Storage settings section (1.3.5)

**Patch:** 1.3.5 · **versionCode:** 25

## Design

New destination **Storage** in the Settings overview (App group) and a
detail screen (`src/app/(tabs)/settings/storage.tsx`) with four groups:

1. **Device space** — free/total from `Paths.availableDiskSpace` /
   `totalDiskSpace`, used-ratio bar, manual recalculate.
2. **Vault data** — Images and Videos from `getStats()` (DB `size` sums +
   counts); Enhanced versions and Thumbnails sizes from directory scans
   (informational; durable documents, never cleared).
3. **Caches** — Story cache (story-video MP4s, count + size) and Other cache
   (`Paths.cache` recursive size), each with a confirmed Clear action.
   Other-cache clearing skips files modified within the last minute
   (in-flight writes). Originals/enhanced files are never touched.
4. **Cache limit** — ChipRow (256 MB / 512 MB / 1 GB / 2 GB / Unlimited,
   default 2 GB) persisted as `storage.cacheLimitBytes`. The limit caps
   story videos + other cache combined, evicting oldest first (other cache
   first — cheap to regenerate — then story videos, keeping the just-encoded
   story). Enforced on limit change, at app launch, and after story encodes
   (encoder prune now reads the same setting instead of its old hardcoded
   1 GiB cap; Unlimited disables pruning).

## Code

- `src/lib/storage-core.ts` — pure: byte formatting, limit parsing/options,
  oldest-first eviction planning (never evicts the kept entry).
- `src/lib/storage-usage.ts` — RN layer: recursive directory inventory,
  `getStorageUsage()`, `clearStoryCache()`, `clearOtherCache()`,
  `get/setCacheLimitBytes()` (settings KV, cached), `enforceCacheLimit()`.
- `src/lib/encoder.ts` — prune reads the dynamic limit (async).
- `src/app/_layout.tsx` — fire-and-forget `enforceCacheLimit()` after boot
  resumes.
- Navigation: destination + overview group + stack screen; nav test updated.

## Verification

- Unit: formatting, limit parsing, eviction planning (oldest-first, keep,
  unlimited, under-budget).
- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- Device QA: Storage screen values sanity (free space plausible, vault
  totals match overview), clear-other-cache reduces size, limiter chip
  change persists after restart, capture restored ON.
- Release: prebuild (no `--clean`), build under `MemoryMax=8G`, atomic
  publish, live endpoint verification.
