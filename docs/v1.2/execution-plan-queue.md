# v1.2 Execution Plan — Scheduled Batch Upscaling (phases 1–3)

> Working plan for the implementing agent. Source design: docs/v1.2/plan.md (§4–§9) as
> amended by the review thread (thr_z26fqcw2td). Scope here: phases 1–3 only — model
> bring-up, viewer integration, batch queue + scheduler. Export (phase 4) and settings
> polish (phase 5) are NOT in scope.

## Locked decisions (from review + owner)

1. **Model: RealESRGAN_x2plus (RRDBNet, 16.7M params) fp16 .tflite (~34 MB).** Quality
   outranks speed — long runtimes are acceptable. NOT the SRVGG compact (~5 MB) family.
   Source checkpoint: xinntao/Real-ESRGAN official v0.2.1 release, `RealESRGAN_x2plus.pth`,
   67,061,725 bytes, SHA-256 49fafd45f8fd7aa8d31ab2a22d14d91b536c34494a5cfe31eb5d89c2fa266abb,
   BSD-3-Clause. Convert fp32→fp16.
2. **Time is not a constraint. No crashes, no overheating.** Calibration device: the
   owner's OnePlus Nord (Snapdragon 765G, CPU-only). Expect ~30–45 s per 192² tile, tens
   of minutes per 1 MP image. Progress UI must show TILE COUNTS, not % alone.
3. **CPU/XNNPACK delegate only for 1.2** (fast-tflite android-gpu had a never-returned-
   delegate bug fixed 2026-04, PR #184 — do not rely on GPU). XNNPACK threads = 2.
4. **Thermal pacing** between tiles (see §C below) via a tiny native module following the
   `modules/story-encoder` pattern; graceful fallback to plain setImmediate yield.
5. DB is currently v13 (`src/lib/db.ts:23`). Queue table = **DB v14**. Search v13 objects
   (`search_fts`, `searchItems()`) must remain untouched.
6. Zero network, model ships in APK (`assets/models/`), outputs only under app cache.
   No new npm dependencies for phases 1–3. `expo-sharing`, `jpeg-js`, `zustand`,
   `react-native-fast-tflite ^3.0.1` already present.

## A. Phase 1 — Model bring-up (no UI)

1. Convert `RealESRGAN_x2plus.pth` → ONNX (opset 17, static 192×192 input) → onnx2tf
   (pinned env `~/onnx2tf-env`) → fp16 `.tflite` → `assets/models/real-esrgan-x2plus.tflite`.
   Numeric gate: fp16 tflite output vs PyTorch reference on 3–5 sample tiles, PSNR ≥ 35 dB
   (target corr ≥ 0.999). Record numbers in the phase notes.
2. `src/lib/upscale.ts`:
   - `upscaleImage(uri, { scale = 2, onProgress })` — decode via `jpeg-js` (RGBA), normalize
     [0,1], tile 192×192 with ≥8 px overlap (clamp-to-edge padding at image borders — never
     zero-pad), run tile, clamp outputs to [0,1] before rounding, linear-blend tile rows,
     materialize final RGBA once (≤16 MB budget), encode via **jpeg-js `encode()`** and write
     to `cache/upscaled/<id>.x2.jpg` with expo-file-system.
     NOTE: expo-image-manipulator CANNOT encode raw RGBA — jpeg-js encode is the path.
   - EXIF orientation must be normalized BEFORE tiling (jpeg-js strips EXIF). Reuse logic
     from `src/lib/exif.ts` / `src/lib/imageDims.ts`.
   - Reuse two preallocated Float32Array buffers across the whole loop (no per-tile allocs).
   - `UpscaleAbortedError` thrown at tile boundaries on cancel (mirror `ImportAbortedError`).
3. Pure-logic vitest suites (extend `src/lib/__tests__`): tile planning (incl. partial
   edge tiles), blend weights, orientation matrix application.
4. **Phase-1 device gate (on the Nord, real vault):** full 1 MP → 2 MP run must keep peak
   app RSS < ~150 MB (`adb shell dumpsys meminfo`), no ANR, cancel mid-run works, 8+ MP
   source refused by input cap. Record tiles/sec (Nord) into `diag-log`.

## B. Phase 2 — Viewer integration

1. `useUpscale` hook: run → write `cache/upscaled/<id>.x2.jpg` → swap URI in ViewerModal →
   revert chip back to original. Stored original is NEVER modified.
2. Enhance action in `ViewerModal` next to Info/Similar/Move/Delete; hidden entirely if the
   model fails to load (fail closed); disabled with explanation above ~8 MP input.
3. Image items only — videos never get Enhance (filter on `type=image`).
4. Single-flight, foreground-only: cancel on leaving viewer / AppState background (reuse
   the cache-wipe AppState hook). Enhance sheet gains "Queue for batch" (phase 3).

## C. Phase 3 — Batch queue + scheduler

1. **DB v14** in `src/lib/db.ts`:
   `upscale_queue(id TEXT PK, item_id, src_name, src_width, src_height, scale INT DEFAULT 2,
   status TEXT, tiles_done INT, tiles_total INT, error TEXT, created_at INT, updated_at INT)`
   + index on (status, created_at). Migration function + test bumping v13→v14.
2. **Settings keys** (existing settings store): `enhance.windowMode` (anytime|night),
   `enhance.windowStart/windowEnd` (minutes-of-day), `enhance.chargingOnly` (off; feature
   deferred until expo-battery), `enhance.autoEnqueue` (off), `enhance.maxPending` (200).
3. **`src/lib/upscale-queue.ts`** — Zustand `useUpscaleQueueStore` mirroring
   `useImportQueueStore` (`jobs`, `active`, `live: { jobId, itemId, tilesDone, tilesTotal }`).
   `resumeUpscaleQueue()` called beside `resumeQueue()` on launch. Runner: strictly one
   image at a time, one tile at a time; persist `tiles_done` every N tiles; killed app
   re-queues `running`; skip jobs whose output already exists in `cache/upscaled/`.
   Enqueue dedupe by (item_id, scale); stale snapshot (size/mtime changed) → failed;
   deleted item → drop row; 200-pending cap.
4. **`runnerDecision()` pure function** — table-driven over (window, charging, appState,
   importActive, embeddingActive, thermalStop, memWarning, userCancel) → run | pause | idle.
   Ladder (highest wins): cancel > memory warning > backgrounding > import/embedding active
   > thermal stop > window/charging. Heavy phases never overlap (imports → embeddings →
   enhance, drained in that order).
5. **`pacingDelayMs()` pure function**: thermal headroom ≥0.8 → 0 ms; 0.5–0.8 → 250 ms;
   0.3–0.5 → 1000 ms; <0.3 (or battery temp > 42 °C) → stop until recovery (recheck 30 s).
   Native headroom module under `modules/` following `story-encoder` Kotlin pattern (one
   file, PowerManager.getThermalHeadroom + battery temperature); fallback = fixed yield.
6. **Entry points:** Enhance sheet "Queue for batch"; gallery selection-mode "Enhance…"
   (filter type=image + pixel cap + dedupe; confirm "N queued, M skipped (too large)");
   auto-enqueue on import (default OFF) for < ~1 MP images after embedding pass.
7. **UI:** `EnhanceQueueBanner` (clone ImportQueueBanner) showing "Enhancing 3/12 · tile
   45/210"; `/enhance-queue` screen (per-job status, tile progress, cancel job/all, clear
   finished, window summary); Settings → Enhance section.
8. **Vitest suites:** `inWindow()` boundaries + midnight wrap; `runnerDecision()` full
   table; `pacingDelayMs()` bands + battery clamp + missing-API fallback; eligibility
   filter; claim/stale/dedupe logic; "never overlaps embeddings/imports" regression.

## Working rules

- Expo project (SDK 54+, pnpm). Check `package.json` expo major before touching Expo APIs;
  docs: https://docs.expo.dev/versions/v54.0.0/ . Use `npx expo install` for any dep.
- NEVER edit `android/` or `ios/` by hand (CNG) — config in app.json / config plugins.
  Exception: the new native module under `modules/` follows the existing story-encoder
  structure, which is a supported local module.
- Keep non-route code out of `src/app/` (routes only); components in `src/components/`,
  logic in `src/lib/`.
- Run `npx tsc --noEmit` and `npx expo lint` green before declaring any phase done; vitest
  suite green (`npx vitest run`).
- Do not bump `app.json` version/versionCode (release step is out of scope).
- Device-gate steps (RSS, thermal, Nord timings) require the owner's Nord — implement
  everything, then list the exact `adb`/manual checks for the owner to run.
- Rate limit: work single-threaded, batch tool calls, no parallel subagents (shared nvidia
  provider cap ~40 RPM).
