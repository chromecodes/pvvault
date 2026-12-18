# 1.4.3 — Video viewer controls blocked: plan

## Scope

- Render the active video page directly in `ViewerModal` instead of inside the disabled native `PagerView`.
- Add explicit Android touch z-order to viewer chrome and every interactive VideoPlayer overlay so the full-stage gesture/native video layer cannot win button taps.
- Preserve the existing `ViewerMediaPage` props, resume behavior, current item index, and image-only pager behavior.
- Do not change adjustments, transcode jobs, vault data, or backup format.
- (Second defect) `wipeVault()` clears the **entire** `Paths.cache` contents, not just zip/stories work dirs — no durable data lives in cache; the downloaded update APK simply re-downloads.

## Verification

1. Reproduce blocked Close viewer / Adjust on 1.4.2 (done).
2. Run `npx tsc --noEmit`, `npx expo lint`, and `npx vitest run`.
3. Build and sign 1.4.3 / versionCode 32 under the 4 GiB cap, then install with `adb install -r`.
4. On the Nord, verify Close viewer, Play/Pause, Adjust, a preset, Reset, trim start/end, and derived-copy actions.
5. Verify video-surface gestures and an image-viewer paging regression, then continue the deferred 1.4 E2E matrix.
6. Verify the cache fix on the Nord: after "Delete entire vault" (only when the vault is already empty/test data), `dumpsys diskstats` app-cache size for `com.pvvault.app` drops to ~0 and Storage's "Other cache" reads 0 B.
7. Write `patch_fixed.md` after implementation, verification, and live publication.
