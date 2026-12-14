# Patch issue — Stories rebuild from scratch after every app restart

**Patch:** 1.2.5 (from 1.2.4 / `versionCode` 15)
**Type:** bug + same-class durability defects
**Status:** fixed in 1.2.5 (`versionCode` 16) — see [patch_fixed.md](./patch_fixed.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

This file records every issue found for this patch. The reported symptom is in
§1–§5; the full memory-only state audit that produced the companion fixes is in
§6.

---

## 1. Expected behavior

- Closing the app fully and reopening it keeps the Stories build. Opening the
  Stories tab after a restart is instant when the vault and the story settings
  did not change.
- Adding one or a few images only indexes those images. Existing stories, their
  frames, manual order, pins, merges and titles stay untouched — the library is
  not re-clustered.
- A full rebuild happens only when a story setting changed, the algorithm/model
  changed, the user taps refresh, or the cache is missing/corrupt.
- Two related guarantees from the audit: a queued import keeps its source across
  an Android cache clear, and a canceled running job stays canceled across a
  process kill.

## 2. Actual behavior

- Every process restart resets the in-memory build (`stories`, `builtKey`). The
  next focus on Stories runs the full "Grouping images / Ordering stories" pass
  again, even when nothing changed.
- Because the build is full-library, importing a handful of images also costs a
  whole-library re-cluster.
- The build key includes `dataVersion`, which starts at `0` each launch and is
  bumped unconditionally by the launch embedding sweep, so it could never match
  across a restart even if it were persisted.
- Queued import archives, running-job cancel intent, encoded story videos, the
  built-video key and the last settings/order writes are also memory- or
  cache-only (§6).

## 3. Reproduction (reported bug)

1. Import a library large enough for the Stories build to take tens of seconds
   or minutes; open Stories once and let it finish.
2. Force-stop the app from recents and relaunch.
3. Open Stories → the full grouping progress runs again.
4. Variant: import 1–5 new images, wait for indexing, open Stories → the whole
   library is re-clustered instead of only assigning the new frames.

## 4. Root causes

| # | Cause | Where |
|---|---|---|
| RC-1 | Build result and built key live only in a Zustand store | `src/lib/store.ts:231-287` |
| RC-2 | Bundled key uses volatile `dataVersion` (reset each launch, bumped by the launch sweep) | `src/lib/store.ts:89,246`, `src/lib/import-queue.ts:469-501` |
| RC-3 | No delta path — clustering always loads and orders every embedded image | `src/lib/stories.ts:144-402` |

## 5. Same-class durability defects found in the same audit

Not the reported symptom, but the same "only in memory / only in cache" failure
mode. Each is fixed by this patch (see [patch_plan.md](./patch_plan.md) §4.7–4.11).

| # | Defect | Impact | Fix (plan section) |
|---|---|---|---|
| D1 | Queued import archives are copied to `Paths.cache/zip-queue-src` (`src/lib/import-queue.ts:107`) | An OS cache clear makes the queued job fail with "Archive missing from cache" (`:345`); user must re-pick the zip | Move archives under `vaultDir/queue-src` + one-time migration (§4.9) |
| D2 | Cancel of a **running** import/upscale job is only a `Set` entry (`src/lib/import-queue.ts:230`, `src/lib/upscale-queue.ts:298`) | Force-stop right after Cancel requeues and resumes the job on the next launch | Persist `cancel_requested` in both queue tables (§4.10) |
| D3 | Encoded story MP4s live in `Paths.cache/stories` (`src/lib/encoder.ts:32`) | Cache eviction forces a re-encode of every story | Durable `vaultDir/story-videos` + pruning (§4.7) |
| D4 | The built-video key (staged "Rebuild" badge) is screen state (`src/app/story/[key].tsx:108`) | Badge state is lost on restart | Persist `builtVideoKeys` in the cache payload (§4.7) |
| D5 | Fire-and-forget writes: 18 × `void setSetting` (`src/lib/store.ts`) and `void saveStoryOrder` (`src/app/story/[key].tsx:173,258`) | The last slider/drag change can be lost on a force-stop | Serialized write-behind prefs + awaited/tx order writes (§4.11) |
| D6 | Story titles (`Story N`) are recomputed on every build (`src/lib/stories.ts:396`) | Numbering can shift after a rebuild | Persist `title` + `nextTitle` in the cache payload (§4.6) |

---

## 6. Memory-only state audit (full findings)

A sweep of every module-level cache, Zustand store, `Set`/`Map` and
`Paths.cache` directory: what is lost on process restart, what that costs the
user, and whether it should change.

Legend: **P1** user-visible loss · **P2** recoverable but expensive · **P3** by
design / cosmetic.

### 6.1 Findings that should be fixed

| # | State | Where | Lost on restart | Impact | Recommendation |
|---|---|---|---|---|---|
| S1 | Story build (`stories`, `builtKey`) | `src/lib/store.ts:231-287` | Entire cluster/order result | Full library re-cluster on every launch (the reported bug) | Persist + reconcile — plan §4.1–4.6 |
| S2 | Story MP4 cache | `src/lib/encoder.ts:32` (`Paths.cache/stories`) | Nothing on a normal restart; files are evictable | OS cache clear forces re-encode of every story | Durable dir + prune — plan §4.7 |
| S3 | Queued import archives | `src/lib/import-queue.ts:107` (`Paths.cache/zip-queue-src`) | Archive bytes; the `import_queue` row survives | After a cache clear, resume fails with "Archive missing from cache" (`:345`); user must re-pick the zip | Documents dir + migration — plan §4.9 |
| S4 | Cancel intent for a running job | `src/lib/import-queue.ts:230`, `src/lib/upscale-queue.ts:298` (`Set<string>`) | The cancellation request | Kill/restart right after Cancel → the job is requeued and resumes | Persisted `cancel_requested` — plan §4.10 |
| S5 | Story video "needs rebuild" badge | `src/app/story/[key].tsx:108` (`builtKeys`) | Per-session map | Cosmetic: the staged-change badge is gone; the player encodes the current order instead | Persist `builtVideoKeys` — plan §4.7 |
| S6 | Fire-and-forget writes | `src/lib/store.ts` (18 × `void setSetting`), `src/app/story/[key].tsx:173,258` | A pref/order change made in the last moments before a kill | Tiny window where a slider/drag does not persist | Await writes / write-behind queue — plan §4.11 |
| S7 | `dataVersion` | `src/lib/store.ts:89` | Resets to `0` every launch | Harmless as a UI signal, **not** a persistence key (it caused the cache churn) | Session signal only; never a durable key — plan §4.8 |
| S8 | Story titles / numbering | `src/lib/stories.ts:396` | Recomputed each build | Numbering can shift after any rebuild | Persist `title` + `nextTitle` — plan §4.6 |

### 6.2 Session caches — intentional, rebuildable (no action)

| State | Where | Notes |
|---|---|---|
| Story player embedding vectors | `src/app/story/[key].tsx:28` | Rebuilt from `items.embedding` on demand; invalidated by `dataVersion` |
| SQLCipher DB handle | `src/lib/db.ts:25` | Reopened at boot |
| TFLite model handles | `src/lib/embeddings.ts:36`, `src/lib/upscale.ts:65` | Loaded lazily |
| Encoder in-flight map | `src/lib/encoder.ts:54` | Deduplicates concurrent encodes only |
| Master key promise | `src/lib/crypto.ts:23` | Key itself is in Android Keystore via SecureStore (durable) |
| Memory snapshot / limiter counters | `src/lib/memory-limiter.ts:201-205` | Device state, not user data |
| Thermal native cache | `src/lib/thermal.ts:21` | Device state |
| Keep-alive refcounts / status | `src/lib/background-keepalive.ts:108-115` | Recreated when work restarts |
| Build/embedding progress banners | `src/lib/import-queue.ts` (`live`), `src/lib/upscale-queue.ts` (`live`) | DB rows show the real job state after `refresh()` |

### 6.3 By design — should stay ephemeral (no action)

| State | Where | Why |
|---|---|---|
| App lock (`locked`) | `src/app/_layout.tsx` | Re-locks on launch/background by security design |
| Gallery selection, viewer index, zoom, scroll | `src/components/GalleryScreen.tsx`, `ViewerModal.tsx` | Pure UI transients |
| Search input, cursor, similarity results | `src/app/search.tsx` | Re-run on demand; recent/saved searches are persisted |
| Import/upscale live progress | queue stores | Recomputed from DB rows |
| Pending APK update manifest | `src/lib/store.ts:74` | Re-checked at launch |
| Diagnostics ring buffer | `src/lib/diag-log.ts:41-48` | Flushed every 3 s; a hard kill can lose the last seconds (acceptable) |
| Favorites override map | `ViewerModal` | The DB write follows immediately |
| `appearanceVersion` | `src/lib/store.ts:53` | Re-render signal only |

### 6.4 Already durable (for contrast)

Items/media/thumbnails (documents dir), folders, favorites, settings, recent and
saved searches, story pins/orders/merges, import and upscale queue rows +
per-entry progress, enhanced 2× outputs, search FTS + backfill cursor, diag log,
dismissed update version, master key (SecureStore).

---

## 7. Scope

In scope (fix details in [patch_plan.md](./patch_plan.md) §4):

- persisted + incremental story build cache (S1, S7, S8);
- durable story videos and persisted built-video key (S2, S5);
- queued import archive durability (S3);
- persisted running-job cancel intent (S4);
- write-through for story order/pins and settings (S6).

Out of scope:

- clustering quality changes; the manual refresh stays a full rebuild;
- story player/export UX changes;
- any native change — this is a JS/DB-only patch (`versionCode` 15 → 16).
