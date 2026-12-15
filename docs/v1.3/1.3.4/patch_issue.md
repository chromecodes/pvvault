# Patch issue — ×4 enhance via utility drawer (1.3.4)

**Patch:** 1.3.4 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.3, versionCode 23
**Plan:** [patch_plan.md](./patch_plan.md)

## Request

> Can we do 4× upscale instead of 2×? … Let's implement that on clicking the
> enhance icon on the utility drawer, open an inline drawer upwards listing
> ×2, ×4.

Constraints established in-thread: time is not an issue; the device must
handle the process correctly (memory/thermal control); the user asked for a
size estimate at 512×768 × ~16,000 files (≈9–16 GB of ×4 outputs, answered
before implementation).

## Model decision

The existing bundled model (Real-ESRGAN x2plus, fp16 TFLite) is the best
*practical* choice already integrated and validated on-device. For ×4 the
user chose a **native Real-ESRGAN x4plus** model over cascading ×2 twice:
single-pass coherence, same RRDB family, converted via the same proven
route as x2plus (official v0.1.0 weights → ONNX opset 17 static 192×192 →
onnx2tf fp16 → PSNR ≥ 35 dB gate vs PyTorch). Conversion and build
processes run under an operator-set systemd memory scope (final: 8 GB).

## Defects/limits this patch must address

- Pipeline threw for any scale ≠ 2 and bundled only the ×2 model.
- Tile geometry hardcoded ×2 in `planTiles`, weight profiles, band overlap,
  and the RN runner (tile-out sizes, band heights, output offsets).
- Output budget 4 MP refused every ×4 output ≥ 512×512-class sources
  (512×768 @×4 = 6.3 MP).
- Enhanced state was one file per item (`.x2.jpg`); the queue stored a
  per-job scale but the runner ignored it, and orphan cleanup preserved
  only `.x2.jpg` names (it would have deleted `.x4.jpg` outputs).
- Viewer had no scale choice: Enhance ran ×2 immediately, and the status
  pill / toggle hardcoded "2×".
