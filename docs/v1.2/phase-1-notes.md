# v1.2 Phase 1 — Model bring-up notes

## Conversion record (build-time only — this machine)

| Step | Tool | Result |
|---|---|---|
| Checkpoint | xinntao/Real-ESRGAN v0.2.1 `RealESRGAN_x2plus.pth` | 67,061,725 bytes, SHA-256 `49fafd45…266abb` — **matches the locked hash** |
| ONNX export | torch 2.14.1+cpu, opset 17, static 1×3×192×192, legacy (TorchScript) exporter | `/tmp/real-esrgan-x2plus-192.onnx` (67,072,862 B) |
| TFLite | onnx2tf 1.28.8 (`~/onnx2tf-env`), `-eatfp16`, CPU (TF 2.21) | `real-esrgan-x2plus-192_float16.tflite` — **33,810,272 B** |
| Shipped as | `assets/models/real-esrgan-x2plus.tflite` | fp16, input 1×192×192×3 f32 NHWC, output 1×384×384×3 f32 |

Architecture notes (verified against the state dict, 702 tensors, 16.69M params):
RRDBNet x2plus = pixel_unshuffle(2) front (3→12 ch) → conv_first 12→64 → 23 RRDBs
(3 RDBs × conv1..conv5, grow 32, ×0.2 residuals) → conv_body → nearest ×2 → conv_up1
→ lrelu(0.2) → nearest ×2 → conv_up2 → lrelu → conv_hr → lrelu → conv_last. `basicsr`
is not installed in the venv, so the architecture is defined in pure torch in
`scripts/convert-x2plus/01_export_onnx.py` (state dict loads with `strict=True`).

Environment hiccups (recorded so the next conversion doesn't re-trip):
- torch 2.14's default (dynamo) ONNX exporter emits a graph onnx2tf 1.28.8 can't parse
  → export with `dynamo=False`.
- onnx2tf downloads a dummy calibration .npy from GitHub/Wasabi at startup; this
  machine's proxy garbles both URLs → synthesize
  `calibration_image_sample_data_20x128x128x3_float32.npy` (20×128×128×3 f32) into the
  working dir first. It is only dummy test data (used by `-cotof`/`-coto`, which we don't
  run) — the model itself is never touched.

## Numeric gate (fp16 tflite vs PyTorch reference, 5 random 192² tiles)

Interpreter: LiteRT CPU, 2 threads (matches the on-device XNNPACK config).

| Tile | PSNR | corr | max abs diff |
|---|---|---|---|
| 0 | 86.04 dB | 0.999998 | 0.00030 |
| 1 | 86.07 dB | 0.999998 | 0.00030 |
| 2 | 85.93 dB | 0.999998 | 0.00036 |
| 3 | 86.14 dB | 0.999998 | 0.00029 |
| 4 | 85.92 dB | 0.999997 | 0.00031 |

**Gate: PASS** (required ≥ 35 dB; target corr ≥ 0.999 — got 85.9 dB / 0.999998).

## Code shipped (no UI)

- `src/lib/upscale-core.ts` — pure logic (vitest, no RN imports): tile planning
  (irregular-stride safe), seam ramps (exactly complementary over any shared band),
  band accumulator (streaming blend, ≤16 MB final RGBA), tile extraction with
  clamp-to-edge padding, EXIF orientation transforms, caps, `inWindow`,
  `runnerDecision`, `pacingDelayMs` (phase-3 logic landed early as pure functions).
- `src/lib/upscale.ts` — RN pipeline: EXIF-normalize → jpeg-js decode → tiled CPU
  inference (two preallocated Float32Array tile buffers) → band blending → single
  jpeg-js `encode()` → `cache/upscaled/<id>.x2.jpg`. Cancel via `UpscaleAbortedError`
  at tile boundaries; `setImmediate` yield between tiles; thermal-pacing seam
  (`pacing` option) ready for the phase-3 runner.
- `src/lib/__tests__/upscale-core.test.ts` — 33 tests: coverage/clamping, ramp
  complementarity (uniform + clamped strides), constant-image reconstruction,
  disagreeing-tile blend, multi-band finalize, orientation matrix, caps, window
  math, full runner-decision ladder, pacing bands.
- `scripts/convert-x2plus/01_export_onnx.py`, `02_validate_tflite.py` — reproducible
  conversion + numeric gate.

Memory-safety caps (locked): input refused above 8 MP (never attempted); output
materialization budget 4 MP = 16 MB RGBA by default (`maxOutputPixels` option — the
1 MP → 4 MP expected case from plan §5). Sources between 1–8 MP fail with
`UpscaleTooLargeError('output')` rather than risk OOM on the Nord; raising the budget
after the device gate shows headroom is a one-line change.

## Phase-1 device gate (owner, on the Nord — not yet run)

1. Peak RSS on a full 1 MP → 2 MP run < ~150 MB:
   `adb shell dumpsys meminfo com.pvvault.app | grep -E "TOTAL|Heap"` before/during/after.
2. No ANR: `adb logcat | grep -iE "ANR|not responding"` during a run.
3. Cancel mid-run returns to the original cleanly (UI gate in phase 2; the
   `shouldAbort` path is already covered by unit tests).
4. 8+ MP source refused (`UpscaleTooLargeError('input')`), never decoded.
5. Record tiles/sec on the Nord into diag-log (`upscale` tag) — run already logs
   `msPerTile`; convert: tiles/sec = 1000 / msPerTile.
