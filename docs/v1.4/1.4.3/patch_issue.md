# 1.4.3 — Video viewer controls blocked: issue

## Expected vs actual

Expected: Close viewer, transport controls, Adjust, presets, trim controls, Reset, and derived-copy actions respond to touches during video playback.

Actual on Nord AC2001 with 1.4.2 / versionCode 31: the colour-bar clip opens and a video-surface tap toggles chrome, but Close viewer and Adjust do not respond. The same blocked touch path was inconclusive during the earlier device disconnect; the final E2E pass now reproduces it consistently.

## Reproduction

1. Open Videos → `1000506541.mp4`.
2. Tap the video surface to show chrome.
3. Press Adjust; the adjustments panel does not open.
4. Press Close viewer; the viewer remains open.
5. Android Back closes the viewer, confirming the app itself is responsive.

## Root cause

`ViewerModal` originally rendered every media page inside Android `PagerView` with `scrollEnabled={!isVideo}`, while `VideoPlayer` placed a full-stage RNGH/native video layer beneath overlays that had no explicit Android touch z-order. Video-surface RNGH gestures still work, which masks the problem until an RN button is pressed. Removing the disabled pager changed the failed button taps into surface/chrome toggles rather than fixing them, confirming that overlay touch stacking is also load-bearing. The correction therefore both mounts the active video outside the pager and assigns explicit z-order to viewer chrome, transport controls, adjustment panel, HUD, and error overlays.

## Acceptance

- Close viewer and all video controls receive touches reliably.
- The video surface retains tap, seek, scrub, brightness/volume, and pinch gestures without horizontal page changes.
- Image paging and image viewer chrome remain unchanged.
- Static checks and native/release build pass; fixes are installed and verified on the Nord before continuing the remaining E2E matrix.

## Second defect (admin report, folded into 1.4.3 — not yet published)

Expected: "Delete entire vault" removes vault data **and** its caches; Storage then shows ~0 B cached.

Actual: after deleting the vault data on the Nord, app cache remained ~0.97 GiB (`dumpsys diskstats` App Cache Size for `com.pvvault.app` = 1,043,050,496 B).

Root cause: `wipeVault()` → `clearWorkCaches()` deleted only `zip-import-*`, `zip-queue-src` and `stories` from `Paths.cache`. Everything else survived: the native image cache (~1 GB, decrypted vault imagery), image-manipulator/transcode temps, `zip-import` staging, `migration`, backup staging, diag log, and the downloaded update APK.

Acceptance: a vault wipe empties the whole OS app cache (nothing durable lives there — regenerable/re-downloadable by contract); all other 1.4.3 acceptance above unchanged.
