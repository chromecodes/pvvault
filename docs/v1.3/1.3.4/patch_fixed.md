# Patch fixed — Native ×4 enhance with scale drawer (1.3.4)

**Patch:** 1.3.4
**Released:** 2026-12-16
**Version name:** `1.3.4` · **versionCode:** `24` · **runtimeVersion:** `1.3.4`
**Implementation commit:** `3faf46d`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.4-24.apk`
**SHA-256:** `66ec1c7231ca83dbbcf030fcdfe95263b51b5fdf6aa37552890e1739653f6b39`
**Size:** 135,606,274 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`
**×4 model asset:** `assets/models/real-esrgan-x4plus.tflite` — 33,799,072 bytes,
SHA-256 `238edd121a5099d41ee1af766f8ed41c614d2129f8a89ce2f31d78e54c7a283b`

---

## 1. What was delivered

- **Native ×4 enhancement** — Real-ESRGAN x4plus converted from the official
  v0.1.0 weights (`RealESRGAN_x4plus.pth`, sha256
  `4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1`) to a
  static-shape fp16 TFLite (192×192 → 768×768) via the same route as x2plus
  (`scripts/convert-x4plus/`, onnx2tf). No cascade: one native pass per scale.
- **Scale drawer** — tapping Enhance in the viewer's utility tray opens an
  inline upward drawer listing ×2 and ×4 with per-scale state (Standard /
  Enhancing tile n/m / Saved / Showing / Over size budget). Saved rows switch
  the displayed version; unsaved rows start that scale's run. Back closes
  drawer → tray → viewer; paging and chrome toggles close it too.
- **Scale-parameterised pipeline** — tiling geometry, weight ramps, band
  overlap and tile-out sizes all derive from `plan.scale`; outputs are
  `<id>.x2.jpg` / `<id>.x4.jpg`; the queue honours per-job scale (previously
  stored but ignored) and orphan cleanup now preserves `.x4.jpg` files.
- **Budgets** — ×2 keeps the 4 MP output budget; ×4 uses 16 MP (64 MB RGBA),
  covering 768×768 sources (9.4 MP out) up to 1024×1024 (16.7 MP out).
  Memory-warning abort, thermal parking, tile-boundary cancel, and the
  persisted queue are unchanged, so long ×4 jobs park/resume safely.

## 2. Conversion gate

Desktop LiteRT (CPU, 2 threads) vs PyTorch reference, 5 random 192×192 tiles:

```text
tflite input: [1 192 192 3] float32, output: [1 768 768 3] float32
tile 0: PSNR 80.34 dB · corr 0.999999 · max|Δ| 0.00054
tile 1: PSNR 80.40 dB · corr 0.999999 · max|Δ| 0.00071
tile 2: PSNR 80.62 dB · corr 0.999999 · max|Δ| 0.00079
tile 3: PSNR 80.43 dB · corr 0.999999 · max|Δ| 0.00059
tile 4: PSNR 80.19 dB · corr 0.999999 · max|Δ| 0.00060
GATE PASS: worst PSNR 80.19 dB ≥ 35 dB
```

## 3. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **26 files / 310 tests passed** (incl. ×4 geometry, budgets, eligibility) |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Builds ran under systemd scopes per operator instruction (final:
`MemoryMax=8G`); final incremental rebuild BUILD SUCCESSFUL in 1m 26s.

## 4. Device QA — honest limits

Verified on the Nord during this patch (first 1.3.4 build, 8 MP ×4 budget):

- Utility tray → Enhance opens the upward drawer with header and ×2/×4 rows;
  ×2 row shows “Standard”.
- ×4 row for the first vault image (768×768-class) correctly showed “Over
  size budget” at the original 8 MP cap — this is what prompted raising the
  ×4 budget to 16 MP before release.

Completed after the device reconnected, on the final 16 MP build
(sha `66ec1c72…`, installed over the first 1.3.4 build):

- Drawer ×4 row now shows “Larger · slower” (eligible) for the first vault
  image (768×768-class, 9.4 MP out ≤ 16 MP budget).
- Full ×4 run finished: tile progress advanced 0/25 → 25/25 and the pill
  flipped to “Enhanced 4×” (process PSS ~1.1–1.3 GB during the run, stable;
  ~17 s/tile on the Snapdragon 765G).
- Persistence + toggle verified: reopening the image shows “Enhanced 4×”;
  tapping the pill switches to “Original” and back to “Enhanced 4×”.
- Capture protection, turned OFF for QA screenshots, was restored ON at the
  end of QA: switch checked, assurance reads “blocked”, and `adb screencap`
  returns zero bytes. The device was left protected.

The phone's wireless ADB had become unreachable mid-QA (mDNS-advertised but
connection refused, screen locked); QA resumed once the user reconnected
and unlocked it. The ×4 model is additionally numerically validated
(gate above) and the runtime validates input/output shapes fail-closed
(a bad asset surfaces as a run error; ×2 is unaffected as each scale loads
its own model).

## 5. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 24), then
`npm run build:release -- arm64-v8a` inside a `MemoryMax=8G` scope.
Published atomically via a `.tmp` copy + rename; `pvvault-update.service`
regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 24
  versionName: 1.3.4
  sha256: 66ec1c7231ca83dbbcf030fcdfe95263b51b5fdf6aa37552890e1739653f6b39
  sizeBytes: 135606274

HEAD /pvvault/releases/PVVault-1.3.4-24.apk
  HTTP/2 200
  content-length: 135606274
```

## 6. Follow-ups

- None blocking. The on-device ×4 run completed during QA (see §4); if the
  bundled asset ever fails to load on a future device, the drawer surfaces
  the existing fail-closed notice and ×2 remains usable — file a patch then.
