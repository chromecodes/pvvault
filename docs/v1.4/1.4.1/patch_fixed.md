# 1.4.1 — Adjusted video black screen: fixed

## Release

- Version: **1.4.1**
- `versionCode`: **30**
- Release date: **2026-12-17**
- APK: `PVVault-1.4.1-30.apk`

## Fixes

- Moved shader-program and decoder OES-texture creation onto the GL thread after `eglMakeCurrent`, preventing view-construction and no-current-context failures.
- Changed the decoder fragment shader to `samplerExternalOES` with `GL_OES_EGL_image_external` and delivered frame-available callbacks on the GL handler.
- Separated ExoPlayer's configured minimum/maximum buffer durations from its dedicated playback-start and rebuffer thresholds.
- Limited the playback gesture detector to the video surface rather than wrapping the interactive adjustment panel and transport controls.
- Updated `app.json`, `package.json`, and `CHANGELOG.md` for the 1.4.1 / versionCode 30 release.

## Verification

- `npx tsc --noEmit` — passed.
- `npx expo lint` — passed.
- `npx vitest run` — **28 files, 330 tests passed**.
- Release build — **BUILD SUCCESSFUL in 2m 9s** inside the prescribed 4 GiB RAM + 1 GiB swap scope; scope peak was 3.9 GiB.
- APK metadata — versionName **1.4.1**, versionCode **30**.
- `apksigner verify --verbose --print-certs` — passed with APK Signature Scheme **v2**, certificate CN=PVVault.
- ADB package metadata collected before the device became unavailable confirmed 1.4.1 / versionCode 30 was installed while preserving the existing installation.
- Live manifest — versionCode **30**, SHA-256 `48823fcec51e9c611a32abad078b476bbd7fe7a412c2e2bff201dba484a10969`, size **135698206** bytes; both values match the local and published APK.
- Live APK HEAD request — **HTTP 200**, matching `content-length: 135698206`.

## Deferred QA

Per admin instruction on 2026-12-17, no further device testing was performed because the test device became unavailable. Adjusted-playback, preset/reset, transport-control, and adjustment-panel E2E checks are deferred to the final end-to-end QA pass and are not claimed as completed in this record.
