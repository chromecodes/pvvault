# Patch plan — Lift viewer bottom row clear of video controls (1.3.6)

**Patch:** 1.3.6 · **versionCode:** 26

## Fix

`ViewerChrome` gains an `isVideo` prop (from `ViewerModal`'s current item).
When set, the bottom bar's bottom offset increases by 108dp — clearing the
video player's ≈102dp bottom chrome (seek row + controls + paddings) with
margin. For videos the utility anchor is already hidden
(`showUtility={!isVideo}`), so only the Info button moves; image layout is
byte-identical to before. The enhance drawer (image-only) is unaffected.

## Verification

- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- Device QA: image viewer chrome unchanged (Info at its usual corner);
  video-item QA limited — the test vault contains 0 videos, so the lift is
  verified by geometry/inspection rather than playback. The offset (108dp)
  exceeds the measured control-bar height (~102dp) by design.
- Release: prebuild (no `--clean`), build under `MemoryMax=8G`, atomic
  publish, live endpoint verification.
