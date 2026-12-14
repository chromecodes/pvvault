# Patch fixed — Persistent + incremental Stories build (1.2.5)

**Patch:** 1.2.5
**Released:** 2026-12-14
**Version name:** `1.2.5` · **versionCode:** `16` · **runtimeVersion:** `1.2.5`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.2.5-16.apk`
**SHA-256:** `7b3e39cb02257db58bcb2cf57e596067da10e5c4d2b7a84daedd86a9edea117c`
**Size:** 101,762,331 bytes (98 MiB, `arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was fixed

### 1.1 Stories no longer rebuild on every restart

The completed story build is persisted in the encrypted DB as an ids-only cache
(`story_build_cache`, DB v15) and rehydrated at boot. Cold start with an unchanged
vault and settings is a cache **hit**: no clustering work, stories render from the
cache.

The cache signature is `algo | model | threshold | pinSimilarity | universeDigest`
where `universeDigest` is a SHA-1 of the sorted embedded-image ids. The volatile
in-session `dataVersion` is **not** part of the signature.

A full rebuild now happens only when:

- the grouping threshold or pin-similarity setting changed;
- the story algorithm or embedding model changed;
- the user taps refresh;
- the cache is missing/corrupt (or the vault was restored/wiped);
- the delta guard trips (>500 added images or >25% of cached members).

### 1.2 New images are indexed incrementally

`buildStoriesWithCache` / `reconcile` match each new frame against a story's
reference set (pins + group heads + up to 8 farthest-point samples), append it at
the end of the nearest reference group, and cluster remaining singles among
themselves. Existing story ids, order, group boundaries, pins, merges and titles
are preserved. A story that drops below two members leaves its stranded last
frame in `pending` instead of losing it.

Full rebuilds recover pins/orders by exact key or best overlap, persist the
recovered rows under the new key, and only then prune orphaned generations.

### 1.3 Durability fixes from the same audit

- **Queued import archives** moved from `Paths.cache/zip-queue-src` to the durable
  vault dir (`queue-src`), with a one-time awaited migration at launch. "On disk"
  in Settings includes queued bytes.
- **Persisted cancel intent**: both queue tables gained
  `cancel_requested`; a canceled running/queued job stays canceled across a
  process kill instead of silently resuming. Shared launch recovery lives in
  `src/lib/queue-launch.ts`.
- **Durable story videos**: encoded MP4s moved to `vaultDir/story-videos` with a
  1 GiB LRU cap; the last built video key per story is persisted in the build
  payload so the Rebuild badge survives a restart.
- **Write-through mutations**: story reorder/pin/merge write the cache payload,
  pin rows and order rows in one transaction before publishing to the store.
  Preference writes are serialized in a write-behind queue and flushed when the
  app backgrounds (`src/lib/pref-write-queue.ts`).
- **Restore/wipe** clear the persisted cache and call
  `useStoriesStore.getState().reset()` so no in-memory build survives the DB
  clear. The launch embedding sweep bumps `dataVersion` only when coverage
  actually increased.

### 1.4 Schema

DB v15 adds `story_build_cache` (singleton, excluded from backups) and
`cancel_requested INTEGER NOT NULL DEFAULT 0` to `import_queue` and
`upscale_queue`. Existing v14 rows migrate with `0` and no data loss.

---

## 2. Verification (gates)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **21 files / 274 tests passed** |

Suites added/changed for this patch:

- `story-cache.test.ts` — classification, delta guard, reps, group insertion,
  deletions, stable ids, stranded survivor, payload parsing/pruning (28 tests).
- `story-cache-persistence.test.ts` — DB v15 cache round-trip after a simulated
  process kill, restore/wipe clears, unrelated settings writes, v14→v15
  migration with populated queue rows.
- `queue-launch.test.ts` — cancel intent wins over crash-resume for both queue
  tables; untouched rows keep their clock.
- `pref-write-queue.test.ts` — call order and flush semantics.
- `upscale-queue.test.ts` — updated to DB v15 expectations.

---

## 3. Release build

```
BUILD SUCCESSFUL in 11m 36s
1273 actionable tasks: 1237 executed, 36 up-to-date
```

Command: `npm run build:release -- arm64-v8a -Pkotlin.daemon.jvmargs=-Xmx1536m -Dorg.gradle.workers.max=4`
with `ANDROID_HOME` / `ANDROID_SDK_ROOT` pointing at the local SDK.

- `aapt2 dump badging`: `versionCode='16'`, `versionName='1.2.5'`,
  `minSdkVersion '24'`, `targetSdkVersion '36'`.
- `apksigner verify`: **verifies**, APK Signature Scheme v2, RSA-4096,
  certificate `CN=PVVault, OU=Mobile, O=PVVault` — the release keystore, not the
  debug keystore.

## 4. Install + device verification

Installed over the previous release with `adb install -r` (SQLCipher DB and vault
data preserved):

```
Performing Streamed Install
Success
versionCode=16 versionName=1.2.5
```

Core lifecycle test on the physical device (release APK, DB v15):

| Step | Observation |
|---|---|
| Fresh 1.2.5 install → open Stories | Full clustering ran: JS thread at ~100% CPU for ~30–40 s, then idle (JS thread CPU time 0:08 → 0:41). |
| `am force-stop` → relaunch → open Stories | **Cache hit**: JS thread stayed idle (~0%; one 3.4% sample), no clustering pass. |
| Crash scan | No `FATAL EXCEPTION`, no `AndroidRuntime` crash; `ReactNativeJS: Running "main"` only. |

This directly verifies the reported bug: the build survives a full process
restart and only the first build after the upgrade paid the clustering cost.

> UI screenshots and `uiautomator` dumps are intentionally unavailable because
> the app sets `FLAG_SECURE`. Verification above used process/thread-level
> evidence plus the automated suites. The remaining interactive checklist items
> (import N images, settings change, manual merge/pin/reorder, restore, video
> rebuild, queue cancel, wipe) are covered by the unit/DB tests; a user-side
> visual smoke test is still recommended before relying on them in production.

## 5. Publish verification

APK copied to the update server with the non-`.apk` temp file then atomic rename;
the systemd watcher rewrote `update.json`.

```
GET /pvvault/update.json
  versionCode: 16
  versionName: "1.2.5"
  sha256: 7b3e39cb02257db58bcb2cf57e596067da10e5c4d2b7a84daedd86a9edea117c
  sizeBytes: 101762331

HEAD /pvvault/releases/PVVault-1.2.5-16.apk
  HTTP/2 200
  content-type: application/vnd.android.package-archive
  content-length: 101762331
```

Manifest `sha256` matches the local `sha256sum` of the published APK.

---

## 6. Follow-ups (not in this patch)

- Per-story `storyFps` / `storyFit` persistence (video rebuild still uses global
  prefs).
- Stable ids across **full** rebuilds (currently recovered by overlap).
- Incremental story covers/thumbnails (currently `items[0]`).
- Interactive device QA checklist items noted in §4 if the user wants explicit
  visual sign-off.
