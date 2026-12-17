# 1.4.2 — Persistent transcoder jobs and trim export: fixed

## Release

- Version: **1.4.2**
- `versionCode`: **31**
- Release date: **2026-12-17**
- APK: `PVVault-1.4.2-31.apk`

## Implemented

- Added additive DB v17 `video_transcode_queue` with persisted adjustment/trim settings, FIFO status, progress, errors, cancel-intent compatibility, and timestamps.
- Added a strictly single-worker video export queue with per-item active-job dedupe, native progress persistence, failure propagation, derived-output detection, and launch recovery for crash orphans.
- Wired `resumeVideoTranscodeQueue()` into app startup beside the existing import/upscale queues.
- Added validated start-only, bounded, and full-length trim ranges plus player controls to capture Start / End from the current position or restore Full video.
- Restored queued/running/completed/failed export state when reopening a video and added direct Share adjusted copy for the derived MP4.
- Preserved original media and the existing derived-file playback toggle; backup format and story encoding are unchanged.
- Fixed full-length native exports by omitting `endMs` when no end bound exists instead of sending timestamp zero.
- Native transcoding now includes `MediaFormat.KEY_ROTATION` when baking rotation and uses `samplerExternalOES` with `GL_OES_EGL_image_external`.

## Verification

- `npx tsc --noEmit` — passed.
- `npx expo lint` — passed.
- `npx vitest run` — **31 files, 346 tests passed**.
- New tests cover trim validation, adjustment persistence, full-length option omission, DB v17, active-job dedupe, native failure records, launch recovery, completed-output detection, and generic recovery for all three persistent queues.
- `:story-encoder:compileReleaseKotlin` — **BUILD SUCCESSFUL** inside the 4 GiB scope.
- Release build — **BUILD SUCCESSFUL in 2m 3s** inside the prescribed 4 GiB RAM + 1 GiB swap scope. Two earlier attempts were kernel OOM-killed at the same cap; standalone Expo export warmed Metro and incremental retries completed without raising the limit.
- APK metadata — versionName **1.4.2**, versionCode **31**.
- `apksigner verify --verbose --print-certs` — passed with APK Signature Scheme **v2**, certificate CN=PVVault.
- Live manifest — versionCode **31**, SHA-256 `6ea2abc53e34db21fd6b56b9467e680a5fa97269c69ca4f37b8adec27c6783c0`, size **135718594** bytes; both values match the local and published APK.
- Live APK HEAD request — **HTTP 200**, matching `content-length: 135718594`.

## Deferred QA

Per admin instruction, device testing is deferred to the final E2E pass and is not claimed here. That pass must cover adjusted export, unsupported-codec conversion, trim accuracy, audio remux, portrait rotation, derived-copy playback/share, process-kill recovery, long-video behavior, and original-file integrity.
