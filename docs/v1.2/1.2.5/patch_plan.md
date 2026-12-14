# Stories — persistent + incremental build cache

**Status:** implemented — release 1.2.5 (`versionCode` 16); verification and
release evidence in [patch_fixed.md](./patch_fixed.md)
**Target release:** 1.2.5 — patch (bug fix + durability fixes; `versionCode` 16)
**Issue:** [patch_issue.md](./patch_issue.md)
**Scope:** stop re-clustering the whole library on every app launch; persist the
story build, and reconcile only the images that changed. Also closes the
durability gaps from the [patch issue](./patch_issue.md) §5–6
that belong to the same release: queued import archives, running-job cancel
intent, durable story videos, the built-video key and write-through guarantees.

---

## 1. Problem

Stories are rebuilt from scratch every time the app process restarts, even when
nothing in the vault or the Settings changed. On a real library the full build
("Grouping images / Ordering stories") takes minutes, so opening Stories after
every launch looks like the feature lost its work.

Two distinct symptoms must be checked on device (both are covered by this plan):

| Progress text | What is rebuilding | Where |
|---|---|---|
| "Grouping images … N%" | story clustering (embeddings → clusters → order) | `src/lib/stories.ts` |
| "Building video from originals" | per-story MP4 encode | `src/lib/encoder.ts` |

The plan fixes the clustering path (the reported "build state"), and makes the
encoded videos durable so a cache eviction cannot force re-encoding either.

---

## 2. Root causes

### RC-1 — the build cache is in-memory only

`useStoriesStore` keeps `stories` and `builtKey` in a plain Zustand store
(`src/lib/store.ts:231-287`). A process restart resets them to `[]` / `null`, so
the next Stories focus always calls the full `buildStories()`.
`src/app/(tabs)/stories.tsx:54-82` triggers that on focus.

### RC-2 — the build key is volatile

`storyBuildKey()` is `${dataVersion}|${threshold}|${pinSimilarity}`
(`src/lib/store.ts:246`). `dataVersion`:

- starts at `0` on every launch (`src/lib/store.ts:89`, never persisted);
- is bumped by **every** vault mutation, including favorites, deletes,
  upscales and import completion (`src/lib/import-queue.ts:363,500`,
  `GalleryScreen`, `ViewerModal`, `settings.tsx`, …);
- is bumped by `runEmbeddingSweep()` at launch **unconditionally**, even when
  nothing was indexed (`src/lib/import-queue.ts:469-501`, called from
  `src/app/_layout.tsx:91-93`).

So even a persisted key would churn within seconds of launch.

### RC-3 — the build itself is full-library by design

`buildStoriesInner()` loads every embedded image (`src/lib/stories.ts:144-155`),
builds the whole f32 matrix, runs global union-find clustering, then re-orders
**every** cluster (`src/lib/stories.ts:192-402`). There is no delta path, so one
new image costs the entire library.

---

## 3. Goals / non-goals

### Goals

1. Launch with an unchanged vault + unchanged settings performs **zero**
   clustering work; the Stories tab renders from the persisted build.
2. A new embedded image is assigned to its story **incrementally** — work is
   proportional to the number of new/changed images, not the library size.
3. A full rebuild happens only when:
   - `storyThreshold` or `storyPinSimilarity` changed,
   - the ordering algorithm or embedding model changed,
   - the user taps the refresh button,
   - the cache is missing/corrupt, or the delta is too large to reconcile.
4. Manual order, pins, merges and titles survive a restart.
5. Deleting images does not force a rebuild either; removed frames are dropped
   from their story and the rest stays.
6. Companion durability (same release):
   - a queued import archive survives an OS cache clear / "clear cache" and the
     job resumes instead of failing with "Archive missing from cache";
   - canceling a **running** import or upscale job survives a process kill, so
     the job does not silently resume;
   - story MP4s live in a durable directory with pruning;
   - the last built video key per story is persisted (Rebuild badge survives a
     restart);
   - story order/pins and settings are written through, not best-effort
     fire-and-forget.

### Non-goals

- No change to clustering *quality* when a full build does run.
- No change to the story player UX or export flow.
- Not a replacement for the manual refresh button: it stays a full rebuild.
- Not merging unrelated new frames into existing stories just to avoid a new
  story; a frame below threshold for every story goes to `pending` or a new
  story.

**Accepted approximation:** incremental assignment matches a new frame against
each story's representative frames (pins + up to 8 spread samples) instead of
every member. A bridge of new frames that is individually below threshold to an
existing story becomes its own story rather than merging into the old one (a
full rebuild might merge them). The manual refresh remains the canonical
re-cluster.

---

## 4. Design

### 4.1 Persisted cache (DB v15)

New derived-data table — deliberately **not** in `settings`, so it is not
exported in backups and `loadPrefs` does not load a megabyte of JSON:

```sql
CREATE TABLE IF NOT EXISTS story_build_cache (
  id             INTEGER PRIMARY KEY CHECK (id = 1), -- single row
  algo           INTEGER NOT NULL,                   -- STORY_ALGO_VERSION
  model          TEXT    NOT NULL,                   -- e.g. 'mobilenet_v2_fv/1280'
  threshold      REAL    NOT NULL,
  pin_similarity REAL    NOT NULL,
  universe_digest TEXT   NOT NULL,
  payload_json   TEXT    NOT NULL,
  updated_at     INTEGER NOT NULL
);
```

Payload (ids only — item metadata is rehydrated from `items`):

```ts
export interface CachedStory {
  id: string;          // stable story id (route key / pins+orders key)
  title: string;       // "Story 3"
  items: string[];     // displayed order; members = same set
  groupStarts: number[];
  pins: string[];
  reps: string[];      // ≤ 8 frames used to match future imports
}

export interface StoryBuildPayload {
  v: 1;
  stories: CachedStory[];
  pending: string[];   // embedded singles not in any story (hidden)
  nextTitle: number;   // monotonic title counter
  /** story id → last encoded video key; drives the staged "Rebuild" badge */
  builtVideoKeys: Record<string, string>;
  builtAt: number;
}
```

- Payload is ids-only: ~0.3–1 MB for a 12k-image library, one SQLCipher row.
- Rehydration: one chunked `SELECT … FROM items WHERE id IN (…)` (500 ids per
  statement) and wrap rows as `Story` (`members = items`). Missing ids (deleted
  while the app was closed) are dropped and flagged for reconciliation.
- The derived cache is excluded from backup export. Restore clears it, so the
  first open after a restore does exactly one full build.

`STORY_ALGO_VERSION` and `EMBEDDING_MODEL_ID` live in a small native-free module
(e.g. `src/lib/story-cache.ts`) so vitest can import it without pulling
`react-native-fast-tflite`.

DB v15 also adds `cancel_requested INTEGER NOT NULL DEFAULT 0` to
`import_queue` and `upscale_queue` (see 4.10), so one migration covers the
whole release.

### 4.2 Change detection

Signature = `algo | model | threshold | pinSimilarity | universeDigest`.

- `universeDigest` = SHA-1 (QuickCrypto) of the **sorted ids of images with an
  embedding**: `SELECT id FROM items WHERE type='image' AND embedding IS NOT NULL`.
  Exact, so adds/removes/restores are detected; one query per check, ~ms.
- Memoized in module memory by `(dataVersion)`; on cold start always recomputed
  (no persisted `dataVersion`), which also catches a process killed mid-import.
- Settings/algo/model comparison is done on separate columns, so the store can
  distinguish "settings changed → full rebuild" from "universe changed →
  incremental".

Note: the digest covers images beyond the memory input cap
(`HARD_INPUT_CAP`), so a newly embedded image beyond the old cap is still
indexed incrementally. That is intentional (the user's new image should appear)
and differs from a fresh full build, which the memory limiter can cap lower.

### 4.3 Lifecycle

```
app boot (after loadPrefs)
  └─ ensureLoaded(): read cache → rehydrate items → store.stories  (no work if none)

Stories tab focus / manual refresh
  └─ sync({ force })
       ├─ settings/algo/model changed, cache missing, or force → full build → persist
       ├─ digest unchanged                                      → no-op
       └─ digest changed                                        → reconcile → persist
```

`ensureLoaded()` is idempotent and also called from the story player screen so a
deep link does not show "No stories yet" while the tab was never opened.

Keep the existing rAF/timer focus trigger and the build coalescing in the store;
only the decision inside `rebuild()` changes. Keep `building` / `buildProgress`
for the UI; incremental phases show short labels ("Updating stories…").

### 4.4 Incremental reconciliation (pure, testable)

New module `src/lib/story-cache.ts` — no DB/crypto/native imports. Signatures:

```ts
export function classify(cache, settings, digest): 'hit' | 'incremental' | 'full';

export function reconcile(
  stories: CachedStory[],
  removedIds: string[],
  added: { item: VaultItem; vec: Float32Array }[],
  opts: { threshold: number; pinSimilarity: number; nextTitle: number; pending: string[] }
): { stories: CachedStory[]; pending: string[]; nextTitle: number };
```

Steps:

1. **Removals** — filter removed ids out of `items`, `pins`, `reps`; clamp and
   dedupe `groupStarts`; drop stories with < 2 items. Persist cleanup of their
   `story_pins` / `story_orders` rows.
2. **Additions** — process oldest → newest. For each added frame:
   - score against every story's `reps` (dot product; vectors L2-normalized);
     keep `bestStory` + `bestSim`;
   - if `bestSim >= threshold`, place it into that story:
     - group = best pin group when `storyPins.length > 0` and that pin's
       similarity `>= pinSimilarity`; otherwise the trailing group (create one
       if the story is fully claimed by pins);
     - insert **at the end of the group** (preserves manual order and narrative
       head; no full re-chain);
     - recompute `groupStarts`; update `reps` (add if max sim to reps `< 0.98`
       and cap not reached);
   - else collect into `unmatched`.
3. **Delta clustering** — union-find only over `pending ∪ unmatched`
   (O(k²), k = new frames since the last build). Groups with ≥ 2 connected
   members become new stories, ordered with the existing
   `orderClusterWithGroups` (cheap: small input); singles stay in `pending`
   (cap 200 newest).
4. **Guardrail** — if `added.length > 500` or `added.length > 25%` of cached
   members (restore / model change / crashed import), do a full rebuild
   instead. Incremental must never silently become a second full build.
5. **Persist** — one `INSERT OR REPLACE` of the cache row inside a transaction
   together with the touched `story_orders` / `story_pins` rows; then update the
   Zustand store.

Cost per new frame: `Σ reps` dot products — with ~300 stories × 8 reps × 1280
dims ≈ 3M multiply-adds; tens of ms for a typical import, all yielding through
`setImmediate` (same policy as the existing build).

### 4.5 Stable story ids

Today `key = storyKeyOf(memberIds)` (`src/lib/stories.ts:56-60`), so any
membership change re-keys the story and orphans its pin/order rows; full builds
recover them through `getSavedStoryOrderByOverlap()` (`src/lib/db.ts:1022`).

For incremental builds:

- an existing story **keeps its id forever**, even as members are added/removed;
- a new story gets `storyKeyOf(newMemberIds)` once, then keeps it;
- a merge keeps the first story's id (`mergeStories` currently re-hashes the
  union at `src/lib/story-merge.ts:43`; change it to keep `a.key`);
- a **full rebuild** may still re-key clusters (existing behavior); saved
  orders/pins are recovered by exact key or overlap, then the new cache is
  persisted and orphaned pin/order rows are pruned
  (`DELETE … WHERE key NOT IN (…)`).

This makes route keys, pins and manual orders stable across normal use. Pins and
orders still live in their existing tables (unchanged schema); they are updated
write-through on every mutation.

### 4.6 Write-through mutations

Every mutation that currently only touches the store must also persist the
cache payload:

| Mutation | File | Cache write-through |
|---|---|---|
| drag reorder | `src/app/story/[key].tsx:166-184` | persist new `items`/`groupStarts` |
| pin/unpin/swap | `src/app/story/[key].tsx:281-335` | persist `pins` + new order |
| merge | `src/lib/story-merge.ts` | upsert merged story, delete source |
| full build | `src/lib/stories.ts` | persist all stories + reps + pending |
| incremental | store | persist reconciled payload |
| video encode finished | `src/app/story/[key].tsx` (`handleBuilt`) | `builtVideoKeys[storyId]` |
| wipe vault | `src/lib/vault.ts:649` | clear cache + story rows + story videos + queue tables/staging |
| restore backup | `src/lib/db.ts:664` | clear cache (embeddings are not in backups) |

### 4.7 Video cache durability + built-video key (S2 / S5)

`outDir` is `Paths.cache/stories` (`src/lib/encoder.ts:32`). Cache directories
are evictable by the OS, so a restart-after-eviction re-encodes every story.

- Move encoded MP4s to `vaultDir/story-videos` (durable documents dir; included
  in `vaultSizeBytes` and wiped with the vault).
- On write, prune revisions that do not match any current story's
  `storyVideoKey()` and enforce an LRU size cap (e.g. 2 GB / newest 30).
- Keep the encode cache key (`order + fps + fit + size`) unchanged; the player
  already reuses an existing file.
- Persist `payload.builtVideoKeys[storyId] = videoKey` in the same write as the
  story cache. On mount the player reads it (store) instead of relying only on
  `useState<Record<string,string>>` (`src/app/story/[key].tsx:108`), so the
  staged "Rebuild" badge survives a restart. `handleBuilt` updates both the
  screen state and the persisted map.
- One-time migration: the old cache directory is left to the OS; a missing
  video just re-encodes once.

### 4.8 Remove the launch-time churn

`runEmbeddingSweep()` should bump `dataVersion` only when it actually embedded
something (or the auto-enqueue pass changed rows), not unconditionally
(`src/lib/import-queue.ts:500`). The cache no longer depends on `dataVersion`,
but this stops needless gallery reloads and digest recomputes.

### 4.9 Queued import archive durability (S3)

Queue rows are durable in SQLCipher, but the copied source archives live in
`Paths.cache/zip-queue-src` (`src/lib/import-queue.ts:107`). An OS cache clear
loses them and the pump marks the job failed with "Archive missing from cache"
(`src/lib/import-queue.ts:345`). Note the in-code comment "durable across
restarts" is only true for a process restart, not for eviction.

- Move `QUEUE_SRC_DIR` to `vaultDir/queue-src` (documents dir, same place the
  vault already trusts for originals). Keep the filename convention.
- One-time launch migration in `resumeQueue()`: for each live
  (`queued`/`running`) row, if the archive exists only in the old cache
  directory, move it to the new directory **before** the pump starts. If it is
  missing in both, fail the row with a clear re-add message — the bytes are
  unrecoverable.
- Update `deleteCachedZip`, `clearFinishedJobs`, `cleanupOrphans` and the
  staging cleanup to use the new directory.
- `wipeVault()` clears `import_queue`, `import_queue_entries`, `upscale_queue`
  and both staging directories so a wipe cannot leave rows pointing at deleted
  archives.
- Consequence: queued archives now count toward `vaultSizeBytes()`; call this
  out in the storage settings copy.

### 4.10 Persisted cancel intent (S4)

Canceling a running job only adds its id to a `Set` (`src/lib/import-queue.ts:230`,
`src/lib/upscale-queue.ts:298`). Kill the process and the row is still
`running`, so `resumeQueue()`/`resumeUpscaleQueue()` requeue and resume it.

- DB v15 adds `cancel_requested INTEGER NOT NULL DEFAULT 0` to `import_queue`
  and `upscale_queue`.
- `cancelJob()` on a running row sets the column (and keeps the in-memory set as
  the fast path for the current process). `cancelAllJobs()` sets it for every
  running row.
- The pump/runner re-reads the flag at its next file/tile boundary (and at job
  start) and marks the row `canceled` instead of continuing.
- On launch, `resumeQueue()` / `resumeUpscaleQueue()` map rows with
  `cancel_requested = 1` to `canceled` before requeueing anything else.
- `requeueCanceled()` clears the flag along with `status`/`error`.

### 4.11 Write-through guarantees (S6)

- `handleReorder()` currently fires `void saveStoryOrder(...)`
  (`src/app/story/[key].tsx:173`); `applyPins()` does the same after its awaited
  pin write (`:258`). Make both `await` the order write and the cache payload
  upsert before the store update, so a kill right after the gesture cannot lose
  it. Use a single DB transaction for `story_orders` + `story_build_cache`.
- Preferences: the 18 `void setSetting(...)` calls in `src/lib/store.ts` are
  fire-and-forget and can interleave. Add a tiny serialized write-behind queue
  (promise chain) inside the store, expose `flushPendingPrefs()`, and call it
  when `AppState` goes to `background`. Setters stay synchronous for the UI.
  This removes write-order races and limits the loss window to a force-kill
  within the last write.
- Story titles (`Story N`) are persisted in the cache payload, so a restart no
  longer renumbers them (S8).

---

## 5. Files touched

| Area | Files |
|---|---|
| New pure modules + tests | `src/lib/story-cache.ts`, `src/lib/queue-launch.ts`, `src/lib/pref-write-queue.ts`; tests in `src/lib/__tests__/{story-cache,queue-launch,pref-write-queue}.test.ts` |
| DB | `src/lib/db.ts` (v15 migration: cache table + cancel flags; cache CRUD, id/embedding/item lookups, prune, restore clear) |
| Build integration | `src/lib/stories.ts` (cache-ready payload, reps, algo/model constants) |
| Store | `src/lib/store.ts` (`ensureLoaded`, `sync`, digest memo, reconcile flow, write-behind prefs) |
| Screens | `src/app/(tabs)/stories.tsx` (hydrated state), `src/app/(tabs)/settings.tsx` (reset on restore/wipe), `src/app/story/[key].tsx` (built key, awaited writes, deep-link load), `src/app/_layout.tsx` (preload + flush on background) |
| Merge | `src/lib/story-merge.ts` (stable id, cache write-through) |
| Video cache | `src/lib/encoder.ts` (durable `vaultDir/story-videos` + prune) |
| Import queue | `src/lib/import-queue.ts` (queue-src under vault dir + cache migration, cancel flag, conditional sweep bump) |
| Upscale queue | `src/lib/upscale-queue.ts` (cancel flag) |
| Vault lifecycle | `src/lib/vault.ts` (wipe incl. queues + staging), `src/lib/db.ts` (restore clear) |

No native changes → JS-only patch. Per the release rules: `app.json`
`expo.version` and `package.json` go to `1.2.5`, `expo.android.versionCode`
`15 → 16`, `runtimeVersion` `1.2.5`, plus a `CHANGELOG.md` `## [1.2.5]` entry.
Changelog sections: **Fixed** for the story rebuild and every durability item
(queued archives, cancel intent, story videos, write-through). No new user-facing
controls or settings are added, so nothing goes under **Added**.

---

## 6. Tests

### Unit (`story-cache.test.ts`)

- `classify` → `hit` when settings + digest match; `full` on threshold/pin/algo
  change; `incremental` on digest-only change.
- near-story frame joins that story at the end of the correct group;
- frame near pin #2 joins pin #2's group, not pin #1's;
- frame below threshold stays pending; two similar new frames form a new story;
- deletion removes the frame, repairs `groupStarts`, drops < 2-member stories,
  filters pins;
- stable id across add/remove; `nextTitle` monotonic;
- reps: ≤ 8, include pins/heads, `pickReps` deterministic;
- delta guard: 501 added → `full`;
- `builtVideoKeys` round-trip through the payload (S5);
- write-behind prefs preserve call order and flush pending writes.

### DB round-trip (`story-cache-persistence.test.ts`)

Reuse the `node:sqlite` + module-reset pattern from
`src/lib/__tests__/favorite-persistence.test.ts`:

1. migrate a fresh DB to v15, write the cache;
2. abandon the handle ("kill"), reopen (fresh module instance);
3. `getStoryBuildCache()` returns the same payload, stable ids and
   `builtVideoKeys`;
4. `wipeVault` / restore clears it (and the queue tables);
5. unrelated `settings` writes do not touch it;
6. v14 → v15 migration adds both cancel columns with the default `0` and keeps
   populated queue rows (covered in the same file).
7. Launch mapping of persisted cancel intent lives in
   `src/lib/__tests__/queue-launch.test.ts` (pure SQL helper, both tables):
   `running + cancel_requested=1` → `canceled`, plain `running` → `queued`,
   `queued + cancel_requested=1` → `canceled`, other rows untouched.
8. Write-behind preference order/flush: `src/lib/__tests__/pref-write-queue.test.ts`.

### Queue archive migration (unit or fake-fs test)

- `resumeQueue()` moves a live row's archive from the old
  `cache/zip-queue-src` to the new documents dir before pumping;
- a missing-in-both archive fails with the re-add message;
- finished/canceled rows delete the archive from the new directory.

### Device QA (required — performance + lifecycle)

1. Full build once → kill from recents → relaunch → open Stories: instant, no
   "Grouping images"; diag log shows a cache hit.
2. Import 1–5 images, wait for indexing, open Stories: short incremental pass;
   only the new frames move; kill → relaunch → still instant.
3. Change grouping threshold → one full rebuild; restart → instant.
4. Delete a frame → restart → no rebuild; frame gone.
5. Merge + pin + reorder → restart → all preserved with the same route key.
6. Restore a backup → cache cleared → one full build (embeddings are not in
   backups).
7. 8k-image library: cold-start hydrate + digest < 300 ms; 10 new images
   incremental < 2 s on a mid-range device.
8. Story video: kill/reopen → plays immediately without re-encoding; the
   Rebuild badge state matches the last encoded order.
9. Enqueue a zip, delete `cache/zip-queue-src` (simulates Android clear-cache),
   relaunch → job imports from the documents copy (S3).
10. Start a long import, Cancel while running, force-stop, relaunch → job stays
    canceled and does not resume (S4). Same for one upscale job.
11. Reorder + pin, force-stop immediately → both survive (S6).
12. Wipe vault → queue rows, staging dirs and story videos are gone.

Gates: `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.

---

## 7. Implementation phases

| # | Phase | Estimate |
|---|---|---|
| 1 | `story-cache.ts` pure reconcile + tests | 4 h |
| 2 | DB v15: cache table, cancel flags, CRUD/lookups/prune, round-trip tests | 3.5 h |
| 3 | Store: `ensureLoaded`/`sync`, digest memo, reconcile wiring, write-behind prefs | 3 h |
| 4 | Full build produces cache payload + reps; write-through mutations; built-video key | 3 h |
| 5 | Queued archive durability + old-cache migration (S3) | 1.5 h |
| 6 | Persisted cancel intent for import/upscale (S4) | 1 h |
| 7 | Durable story videos + pruning (S2) | 1 h |
| 8 | Device QA, diag verification, fixes | 3.5 h |

**Total ≈ 20–21 h (about 2.5 working days).**

Implementation notes (post-build):

- Launch recovery was extracted to `src/lib/queue-launch.ts` so the SQL for both
  queue tables is unit-tested without importing expo-sqlite or native queues.
  Queued rows with `cancel_requested=1` are also canceled (not just running).
- `migrateQueueSources()` awaits every `copy()` before deleting the legacy
  archive, so the pump never starts on a half-migrated file.
- The launch embedding sweep bumps only when coverage after the sweep is greater
  than before, so a no-op launch sweep cannot invalidate the cache.
- Full-build overlap recovery persists adopted pins/orders under the new key
  before `pruneStoryRows()` removes the old generation.
- `commitStories` waits for the cache + pin/order transaction before publishing
  the new stories to the store (write-through ordering).
- Restore/wipe call `useStoriesStore.getState().reset()` so the in-memory copy
  cannot survive a DB clear.
- A story that drops below 2 members leaves its stranded last frame `pending`
  instead of silently losing it.

---

## 8. Acceptance criteria

- Cold start with unchanged vault/settings: **no clustering work**; stories
  render from cache right after the DB opens.
- Adding N images costs O(N), not O(library); existing story order, pins and
  merges are untouched.
- “Only rebuild if a setting changed”: threshold/pin-similarity/algo changes and
  the refresh button are the only full-rebuild triggers (plus cache
  missing/corrupt and the delta guard).
- Deletes and merges survive restart without a rebuild.
- Encoded story videos survive a process restart and app cache eviction; the
  built-video key and Rebuild badge survive too.
- A queued import archive survives an OS cache clear and the job resumes.
- A canceled running import/upscale job stays canceled across a process kill.
- A reorder/pin made immediately before a force-stop is on disk.
- Wiping the vault clears stories, queue rows, staging dirs and story videos.
- `tsc`, lint and vitest are green; no regressions in
  `orderClusterWithGroups` / `reorderWithinGroups` semantics.

---

## 9. Risks & open decisions

| Risk / decision | Mitigation |
|---|---|
| Incremental matching via reps is approximate for long, heterogeneous stories | reps = pins + group heads + farthest-point sample (cap 8); manual refresh available; document the approximation |
| Stable ids diverge from a later full rebuild's hash keys | pins/orders recover by exact key or overlap; prune orphans only after a successful rebuild |
| Order/payload write latency on drag end | one transaction per committed gesture (the ribbon reports the final order once), not per drag frame |
| Story videos become durable and grow | prune old revisions + LRU cap; wiped with the vault if stored under `vaultDir` |
| Reps cap misses a cluster at the fringe | delta guard + manual refresh; cap is tunable |
| Insert position policy | default: append at the end of the nearest group (preserves manual order). Alternative: insert after the most similar frame → changes user order, not recommended |
| Queued archives move under `vaultDir` → they count toward vault size and are deleted by wipe | intentional: a wipe drops the queue rows too; mention queued bytes in the storage copy |
| Old cache archives are gone before the update is installed | one-time migration moves only what still exists; missing bytes fail the row with a clear re-add message (no way to recover) |
| Cancel flag adds an `ALTER TABLE` to v15 | column default `0`, existing rows behave exactly as today |
| Write-behind prefs can still lose the last write on a force-kill | flush on `AppState` background; story order/pins are awaited directly |

---

## 10. Follow-ups (not in this fix)

- Persist `storyFps`/`storyFit` per story (video rebuild currently depends on
  global prefs).
- Stable ids across **full** rebuilds (carry old ids by overlap).
- Incremental story thumbnails/covers (currently `items[0]`).
