# v1.2 Phase 3 — Batch queue + scheduler notes

## What shipped

- **DB v14** (`src/lib/db.ts`): `upscale_queue` (id, item_id, src_name,
  src_width/height snapshot, scale, status, tiles_done, tiles_total, error,
  created_at, updated_at) + `idx_upscale_queue_status (status, created_at)`.
  Search v13 objects untouched (covered by test).
- **`src/lib/upscale-queue.ts`**: `useUpscaleQueueStore` (jobs/active/live
  tile counts), `enqueueItems` (dedupe by (item_id, scale), 200-pending cap,
  eligibility filter, already-done skip), runner (one image, one tile;
  persist `tiles_done` every 20 tiles; killed app re-queues `running`;
  deleted item → drop row; missing/stale source → failed; existing output →
  skip), `resumeUpscaleQueue()` beside `resumeQueue()` at launch,
  foreground re-evaluation, `cancelJob`/`cancelAllJobs`/`requeueCanceled`/
  `clearFinishedJobs`, auto-enqueue after the embedding sweep (default OFF,
  ≤ ~1 MP).
- **Scheduler**: `runnerDecision()` table (upscale-core) evaluated between
  jobs — cancel > memory > backgrounding > imports/embeddings > thermal >
  window/charging. Heavy-phase signals flow via `registerHeavyPhaseSignals`
  (import-queue registers at module init — one-way dependency, no cycle).
  `pacingDelayMs()` bands (0 / 250 / 1000 / stop) driven by the native
  thermal module; the tile loop parks (30 s recheck) on thermal stop.
- **`modules/thermal-pacing/`**: story-encoder-pattern local Expo module —
  PowerManager.getThermalHeadroom(SEVERE) + battery temperature from the
  sticky battery broadcast; every failure degrades to null (JS falls back to
  plain yields). Wired into the app through `src/lib/thermal.ts` (optional at
  runtime). Registered in package.json doctor exclude.
- **UI**: `EnhanceQueueBanner` (tile-count label, e.g. "Enhancing · tile
  45/210"), `/enhance-queue` screen (per-job status, live tile progress,
  cancel one/all, clear finished, window summary), Settings → Enhance
  section (window mode + night hours, auto-enqueue off, queue link),
  Viewer "Queue" action, gallery selection-mode "Enhance…" with
  "N queued, M skipped" confirm.
- **Tests** (187 total, all green): v14 migration + v13 untouched; enqueue
  dedupe/cap/eligibility; killed-app requeue; deleted-item drop; existing-
  output skip; never-overlap ladder regression; window math; pacing bands.
  The RN boundary (fs/tflite/assets) is mocked; DB runs on real node:sqlite.

## Settings keys

`enhance.windowMode` (anytime|night), `enhance.windowStart`/`windowEnd`
(minutes-of-day), `enhance.chargingOnly` (off; inert until expo-battery),
`enhance.autoEnqueue` (off), `enhance.maxPending` (200).

## Device-gate checklist (owner, Nord)

1. Queue 5–10 images from selection mode → confirm "N queued, M skipped".
2. Banner shows tile counts; `/enhance-queue` shows live per-job progress.
3. Background the app mid-run → pauses at the next tile boundary; return →
   resumes if the window allows (Anytime default).
4. Cancel one job / cancel all → clean stop, originals untouched.
5. Kill the app mid-run → relaunch → the `running` job is re-queued and
   later jobs skip if their output already exists.
6. Thermal pacing: long batch → `adb logcat` (or diag-log export) shows
   250/1000 ms pacing or parked-at-thermal events; battery stays cool to
   the touch (locked rule: no overheating).
7. Night window: set 02:00–06:00, queue work, confirm the runner idles
   outside the window and drains inside it (foreground only).
8. RSS during a full batch: `adb shell dumpsys meminfo com.pvvault.app |
   grep TOTAL` — should track phase-1's per-image budget (≤ ~150 MB peak).
