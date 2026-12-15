# Patch plan — Native ×4 enhance with scale drawer (1.3.4)

**Patch:** 1.3.4 · **versionCode:** 24

## Model conversion

`scripts/convert-x4plus/` mirrors the x2plus route: official
RealESRGAN_x4plus.pth (v0.1.0, sha256
`4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1`)
→ ONNX (opset 17, static 192×192, strict state-dict load)
→ onnx2tf fp16 TFLite → numeric gate (PSNR ≥ 35 dB vs PyTorch, LiteRT CPU).
Asset lands at `assets/models/real-esrgan-x4plus.tflite`, referenced via
`MODEL_ASSET_X4` in `upscale-model-asset.ts`. Converter quirk worked
around: onnx2tf's sample-data download is broken upstream (non-npy
response), so a locally generated dummy calibration `.npy` is supplied in
the working directory for the conversion run (removed afterwards, never
committed).

## Code changes

- **upscale-core**: `planTiles(..., scale)` (output dims, weight spans,
  band overlap scale-aware), `upscaleOutputBudget(scale)` (4 MP ×2 /
  16 MP ×4), `eligibility(item, done, scale)`.
- **upscale.ts**: per-scale model cache (input/output shapes validated),
  one scale-parameterised tiled runner (192px in → 384/768px out),
  per-scale outputs `<id>.x<scale>.jpg`, scale-aware
  exists/delete helpers.
- **upscale-queue**: runner passes job `scale` + budget; skip/eligibility
  per scale; orphan cleanup preserves `.x4.jpg` as well as `.x2.jpg`.
- **useUpscale**: per-item available scales + display preference,
  `run(item, scale)`, `hasScale`/`selectScale`/`displayedScale`,
  `busyScale` for drawer status; revert deletes all scales. Displayed
  version = user pick, else highest saved.
- **Viewer UI**: tapping Enhance in the utility tray toggles
  `ViewerEnhanceScaleDrawer` upward from the anchor listing ×2/×4 with
  per-scale state (Enhance / Enhancing tile n/m / Saved / Showing / Over
  budget). Saved rows switch the displayed version; unsaved rows start the
  run and close the drawer. Back closes drawer → tray → viewer; page
  changes and chrome toggles close it too. Status pill and toggle-version
  action report the actual displayed scale.

## Verification

- Unit: plan geometry at ×4 (768px ramps, 64-row band overlap), budgets,
  scale-aware eligibility. `npx tsc --noEmit`, `npx expo lint`,
  `npx vitest run`.
- Conversion gate: PSNR per tile recorded in patch_fixed.
- Device QA: drawer opens upward with ×2/×4; ×4 run on a small image
  completes and displays (2048×3072 for a 512×768-class source); toggle
  switches original↔enhanced; ×2 saved row re-selects ×2; capture restored
  ON.
- Release: prebuild (no `--clean`), build under `MemoryMax=8G` scope,
  atomic publish, live endpoint verification.
