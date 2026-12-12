# 1.2.0 — Image Upscaling (plan)

> Scope: PLAN.md Update 3 (renumbered 2026-12-12 — 1.1.0 = in-vault search, shipped;
> 1.2.0 = upscaling; 1.3.0 = device-to-device share). All decisions here are locked unless noted
> — privacy and device safety outrank speed. Slow is acceptable; crashes/OOM/ANRs are not.

## 1. Goal

View and export vault images larger than their original resolution — upscale on-device,
never via a cloud service. Upscaled outputs land in `cache/` (story-render pattern) and are
wiped with it. The stored original is never modified.

## 2. Feature shape (what the user sees)

- **Viewer "Enhance" action** — in `ViewerModal` next to Info/Similar/Move/Delete. Tap →
  progress → upscaled image replaces the displayed bitmap (still pinch-zoomable, now sharper
  at 2–4×) with a banner chip to revert to the original.
- **Export upscaled** — "Save to device / Share" from the viewer writes the 2× (optionally
  4×) JPEG/PNG.
- **Batch + scheduled queue** — multi-image enhancement with a run-window scheduler;
  import-time auto-enqueue is one of its settings (off by default).

## 3. Runtime options — evaluated, settled

| Option | Verdict | Why |
|---|---|---|
| `expo-image-manipulator` resize | Baseline fallback only | Free but plain bilinear — no detail recovery |
| TFLite ESRGAN / Real-ESRGAN via `react-native-fast-tflite` | **Chosen** | Same runtime the app already ships (MobileNetV2 works today); RRDB/ESRGAN graph converts cleanly with onnx2tf; fp16 keeps the model ~5 MB; CPU delegate adequate for single-image interactive use |
| ONNX Runtime RN / MNN / pytorch-mobile | Rejected | ORT-RN already rejected for Expo 54+ Android bugs; second ML stack for one feature is not justified |
| Cloud / server upscaling | **Rejected** | Violates the vault privacy model |
| LibRetro / ffmpeg Lanczos | Rejected | Better than bilinear, worse than ESRGAN, no good RN binding |

## 4. Model plan

- **Real-ESRGAN x2 (compact RRDB, animevideo-style)**: 2× scale, ~5 MB fp16 model.
- Convert: PyTorch → ONNX (torch 2.14) → onnx2tf 1.28.8 → fp16 `.tflite` (same toolchain/env
  as MobileNetV2 conversion, `~/onnx2tf-env`). The 1.2 release ships only the `.tflite`;
  the full conversion env is build-time-only.
- Tiling mandatory: model runs on **128×128 or 192×192 tiles** with 8–16 px overlap,
  linear blend, so a 12 MP photo never allocates a 400 MB+ float input. Tile loop in TS
  over typed arrays; each tile input is a small ArrayBuffer (fast-tflite's zero-copy interface).
- Input preprocessing mirrors `embeddings.ts`: decode with `jpeg-js` to RGBA → float32
  CHW/NHWC per model spec → normalize (ESRGAN expects [0,1] or [-1,1] — pin in conversion)
  → run tile → reassemble → write JPEG.
- Validate numerically on-device vs Python reference on 3–5 sample photos (PSNR/SSIM sanity
  + eyeball), like the MobileNetV2 cosine 1.000000 check.

## 5. Device-safety design rules (locked — every one is gated in code)

- **Zero network, zero telemetry** — model ships inside the APK (like MobileNetV2);
  enhance never fetches or calls home, reads/writes only inside the app sandbox.
- **Input pixel cap ≈ 8 MP** — larger sources get Enhance disabled with an explanation
  (they don't need it). The working copy is pre-downscaled to ≤ 1–2 MP before decode, keeping
  the full-image RGBA decode at ≤ 8 MB — the single biggest memory decision in the feature.
- **Tile-level compute only** — every model call is 192×192 (≈ 0.4 MB float in, ≈ 1.8 MB
  float out); a full-image forward pass never exists.
- **JS thread never blocks past one tile** — async `model.run()` + `setImmediate` yield
  between tiles (the RN 0.86 stall-immune path used by the embedding backfill);
  progress updates per tile row keep the UI honest.
- **Streaming output** — blend one tile row at a time; final RGBA (≤ 16 MB for a 4 MP
  output) is materialized once, immediately before the single JPEG encode.
- **Memory-warning abort** — diag-log already records low-memory warnings; the tile loop
  aborts back to the original image when one fires.
- **Single-flight, foreground-only** — one upscale at a time, never overlapping the import
  queue or embedding backfill (the app's "heaviest work never overlaps" rule); leaving the
  viewer or backgrounding the app (same AppState hook that wipes decrypted cache) cancels.
- **Fail closed** — any load/inference error falls back to showing the original image with a
  quiet notice; if the model fails to load, the Enhance action is hidden entirely.
  Enhance can never take the viewer down.

## 6. Scheduled batch upscaling (multi-image)

A persisted, scheduled queue — the `import-queue.ts` pattern applied to enhancement.
All safety rules above still apply; the batch runner is the single consumer of the same
guarded `upscaleImage()` core.

### Entry points
- **Viewer Enhance sheet**: "Enhance now" (current behavior) or "Queue for batch".
- **Gallery/folder selection mode** → "Enhance…" → enqueues every eligible selected image
  (type=image, within the input cap, not already done); confirmation shows
  "N queued, M skipped (too large)".
- **Setting**: auto-enqueue on import — small images (< ~1 MP) enter the batch automatically
  after their embedding pass. Default: off.

### Scheduler core (`src/lib/upscale-queue.ts` + DB v14 — v13 is already taken by search)
- `upscale_queue` table: `id` PK, `item_id` (+ name/width/height snapshot so deleted items
  are detected and dropped), `status` (queued/running/done/failed/canceled), `tiles_done`,
  `error`, `created_at`, `updated_at` — mirrors `import_queue` (v10).
- Settings keys carry the window config (mode, start/end, charging-only, auto-enqueue, cap).
- Zustand `useUpscaleQueueStore` mirrors `useImportQueueStore`
  (`jobs`, `active`, `live: { jobId, itemId, tilesDone, tilesTotal }`).
- Runner loop: **strictly one image at a time, one tile at a time**; `setImmediate` yield
  between tiles; cooperative cancel polled at tile boundaries
  (`UpscaleAbortedError`, like `ImportAbortedError`) — never mid-write. A killed app
  re-queues `running` jobs on next launch; finished outputs already in
  `cache/upscaled/<id>.x2.jpg` are detected and skipped.
- Resume hook: `resumeUpscaleQueue()` called beside the import queue's `resumeQueue()` on
  launch. Pending jobs capped at 200 — the UI explains when full.

### Run windows (Settings → Enhance)
- **Mode**: Anytime (default) | Night window (hours, e.g. 02:00–06:00) | Charging only
  (`expo-battery`, new dependency → dev-client rebuild).
- The runner checks the window **between jobs**; outside the window it idles (no spin) and
  re-evaluates on app foreground. Foreground-only by design — no headless JS, no wake
  locks, no OS services: the vault never computes while closed. Copy sets the expectation:
  "Progresses while the app is open; the window decides when."
- Optional per-focus budget (e.g. ≤ 15 min per focus session, then pause until next
  foreground) as a thermal-politeness cap.

### Preemption ladder (checked between tiles/jobs; highest wins)
1. User cancel (job or whole queue) → stop, mark canceled.
2. Memory warning (`AppState memoryWarning` — the diag-log already listens) → abort current
   image (re-queued), pause until next foreground.
3. Backgrounding (`AppState` change — same hook that wipes decrypted cache) → cooperative
   pause at the next tile boundary; resume on return if the window still allows.
4. Import queue active or embedding backfill running → batch waits; heavy phases never
   overlap (imports → embeddings → enhance, strictly drained in that order).
5. Window/charging/battery rules from Settings → pause/idle.

## 7. UI

- `EnhanceQueueBanner` (non-blocking, like `ImportQueueBanner`): "Enhancing 3/12 · 45%"
  with tap-through.
- `/enhance-queue` screen reusing the import-queue layout: per-job status, live tile
  progress, cancel, clear finished, window summary.
- Settings section: default scale, window mode + hours, charging-only, auto-enqueue toggle,
  queue count.

## 8. Tests (vitest, pure logic first)

- Window math: `inWindow(now, start, end)` boundaries + wrap-past-midnight.
- Eligibility filter: pixel cap, type, dedupe of done items.
- Runner decisions as pure functions: given (window, charging, appState, importActive,
  memWarning) → run | pause | idle — the preemption ladder becomes a table-driven test.
- Tile planning + blend weights (pure).
- Regression suite for "never overlaps embeddings/imports".

## 9. Implementation phases

1. **Model bring-up (no UI)** — convert + bundle `assets/models/real-esrgan-x2.tflite`;
   `src/lib/upscale.ts` with `upscaleImage(uri, { scale, onProgress })`: tile loop, overlap
   blending, JPEG re-encode via expo-image-manipulator, progress callbacks per tile.
   Unit-test the pure parts (tile planning, blend weights) in vitest.
   **Device-safety gate (no UI ships until it passes):** peak app RSS during a full
   1 MP → 4 MP run stays under a ~150 MB budget (`adb shell dumpsys meminfo`); no ANR (JS
   thread yields every tile); cancel works mid-run; backgrounding aborts cleanly;
   an 8+ MP source is refused by the input cap, never attempted.
2. **Viewer integration** — `useUpscale` hook: run → write `cache/upscaled/<id>.x2.jpg` →
   swap URI in the viewer → revert chip; keep the original fully untouched. Gate the action
   behind the input cap (> ~8 MP → Enhance disabled with an explanation). Enhance sheet gains
   "Queue for batch".
3. **Batch queue + scheduler** — DB v14 `upscale_queue`, `upscale-queue.ts` runner with
   windows + preemption ladder, banner, `/enhance-queue` screen, selection-mode "Enhance…",
   vitest suites for window math and the decision ladder. Ships with Anytime + Night window;
   Charging-only lands with `expo-battery` (native rebuild) — defer if it slips.
4. **Export** — Save/Share the upscaled file via existing SAF/share plumbing
   (`expo-sharing`); filename `<name>.2x.jpg`.
5. **Settings + polish** — Enhance toggle/quality, window settings, auto-enqueue toggle
   (off), diagnostics entries (`diag-log`) for timing and pause reasons, empty-state copy.
   Stretch: 4× model — cut from 1.2.0 if the 2× pipeline slips.

## 10. Risks & mitigations

| Risk | Mitigation |
|---|---|
| OOM / process kill on large images | Input pixel cap (~8 MP) + tile-level compute keep peak RSS flat; **gated by a measured `dumpsys meminfo` check in phase 1** (the 1.0.1 zip-OOM lesson, applied to models) |
| Batch queue overload | Single-consumer, foreground-only, window-gated, preemption-checked between tiles, capped at 200 pending jobs — the same bounded-design discipline as the import queue (1.0.1/1.0.2), never N parallel model runs |
| Thermal / battery load | Long runs are user-initiated, visible with % progress (1.0.7 pattern), cancellable, single-flight, foreground-only — no hidden background compute; night windows shift load to when the user isn't interacting |
| Model accuracy after conversion | Proven torch→onnx2tf→fp16 path; numeric validation vs Python before shipping |
| Fast-tflite release-asset bug class (1.0.4) | Same materialize-via-expo-asset + `file://` resolution as `resolveModelSource()` |
| APK size | One fp16 model ≈ 2–6 MB; acceptable next to the ~350 MB debug build (release is far smaller) |

## 11. Non-goals for 1.2.0

- Video frame upscaling, face-specific restoration (GFPGAN-class), cloud fallback,
  replacing stored originals, OS-scheduled background enhancement (headless JS / wake locks /
  services), parallel model runs, 4× model (stretch: cut if 2× slips).

## 12. Current state (baseline before any code)

- 1.1.0 shipped 2026-12-12 — in-vault search via migration v13 (FTS5). Search's `search_fts`,
  `searchItems()` etc. untouched by this plan.
- **DB version is 13** (`src/lib/db.ts`). Upscale queue must use **DB v14**.
- No `upscale.ts`, no model asset, no queue — nothing exists yet. `assets/models/` only
  carries the MobileNetV2 embeddings model today.
- No new dependencies for phases 1–3 (`expo-sharing` already present; `expo-battery` is the
  only planned new dependency and is optional/deferred).
- Release pipeline: `app.json` version 1.1.0 → 1.2.0 (versionCode 10 → 11), same release
  signing key, same self-hosted Tailscale updater; `update.json` re-pointed after
  `assembleRelease` + install + hash verify, per the 1.1.0 roll-out playbook.

## 13. Definition of done

- Phase 1 device-safety gate passes on-device (RSS budget, no ANR, cancel works, background
  aborts, >8 MP refused).
- Viewer Enhance flow: swap, revert chip, input-cap gate, fail-closed fallback.
- Batch queue: enqueue from viewer + selection mode, window + preemption ladder, banner,
  `/enhance-queue` screen, 200-job cap, resume-on-launch, dedupe of already-done items.
- Settings: window mode, auto-enqueue (off), queue count.
- Export: Save/Share via SAF (`<name>.2x.jpg`).
- Release: 1.2.0 APK built under CPU cap, same release key, installed on Nord over 1.1.0,
  `update.json` re-pointed + verified, CHANGELOG entry.
- Full suite green + device pass with a real (unlocked) vault.
