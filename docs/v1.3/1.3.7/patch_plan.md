# Patch plan — Video swipe-seek + auto-hiding overlay (1.3.7)

**Patch:** 1.3.7 · **versionCode:** 27

## Changes

- **Horizontal scrub** (`VideoPlayer`): new `Gesture.Pan` with
  `activeOffsetX([-12,12])` / `failOffsetY([-12,12])`, exclusive against the
  vertical brightness/volume pan. Target = grab position +
  `(dx ∕ width) × duration × 0.5`, clamped; HUD shows signed delta while
  scrubbing and the seek commits on release. Inert while pinch-zoomed.
  Double-tap ±10 s and the seek bar are unchanged.
- **Pager gating** (`ViewerModal`): `PagerView` gets
  `scrollEnabled={!isVideo}` so horizontal swipes seek instead of paging
  while a video is active (close/back to the gallery to change items).
- **Unified chrome visibility**: `ViewerModal` owns the boolean;
  `ViewerMediaPage` forwards `chromeVisible`/`onToggleChrome`/`onShowChrome`
  to `VideoPlayer`, which drops its internal state. Image taps reuse the
  same toggle helper.
- **Auto-hide**: a 3s idle timer in `ViewerModal` hides chrome during video
  playback (reset by toggles, page changes, and open sheets; suppressed
  while action/info sheets, the utility tray, or the enhance drawer are
  open). Tapping anywhere brings it back. Images keep tap-to-toggle with no
  timer (1.3.0 design).

## Verification

- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- Device QA: image viewer regression (chrome toggle, paging); video QA is
  limited — the test vault contains 0 videos, so scrub/auto-hide are
  verified by code inspection + gesture-arena reasoning (exclusive pan
  pair, pager disabled for videos) unless a test clip can be imported
  during QA.
- Release: prebuild (no `--clean`), build under `MemoryMax=4G`, atomic
  publish, live endpoint verification.
