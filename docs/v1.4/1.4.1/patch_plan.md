# 1.4.1 — Adjusted video black screen: plan

## Scope

- Keep all shader program construction on the dedicated GL thread after `eglMakeCurrent` succeeds.
- Preserve the existing in-progress fix that creates the input OES texture only after the EGL context is current.
- Use the Android external-texture sampler/extension required by the decoder surface.
- Keep ExoPlayer's minimum/maximum buffering independent from its much smaller playback-start and rebuffer thresholds.
- Scope playback gestures to the video surface so transport controls, presets, sliders, and Reset remain interactive without toggling chrome.
- Do not change media settings, vault data, backup format, or release scope.

## Verification

1. Reproduce the 1.4.0 black player and capture the constructor/EGL failure (done on Nord AC2001).
2. Compile the native module and run `npx tsc --noEmit`, `npx expo lint`, and `npx vitest run`.
3. Install the corrected APK with `adb install -r`, preserving vault data.
4. Reopen the same colour-bar clip with its persisted adjustment; verify visible frames, advancing playback, and clean AdjustedVideo/EGL logs.
5. Exercise adjustment reset/fallback and one preset change.
6. Write `patch_fixed.md` only after the patch is verified and released through the normal release flow.

## QA deferral

Per admin instruction on 2026-12-17, finish this update without further device testing because the test device is unavailable. Static checks, the memory-capped native build, signing, installation metadata already collected, and live-release verification remain required; adjusted-playback and control E2E checks move to the final end-to-end QA pass and must not be recorded as completed here.
