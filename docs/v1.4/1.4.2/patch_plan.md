# 1.4.2 — Persistent transcoder jobs and trim export: plan

## Architecture brief

- **Primary boundary:** the existing `transcodeVideoCopy(item, adjustment, options)` call remains the small public API used by `VideoPlayer`. It now enqueues a durable job and resolves when that job completes instead of exposing process-local queue internals.
- **Persistent data:** additive DB v17 `video_transcode_queue` rows hold job id, item id, serialized sanitized adjustment, optional start/end bounds, status, progress, cancel intent, error, and timestamps. Illegal trim ranges are rejected before insertion.
- **Queue shape:** pure validation/mapping lives in `video-transcode-core.ts`; native/filesystem execution stays in `video-transcode.ts`; durable status transitions and the single-worker pump live in `video-transcode-queue.ts`.
- **Launch boundary:** `resumeVideoTranscodeQueue()` runs beside import/upscale recovery, requeues crash orphans, skips outputs already completed on disk, and starts the worker.
- **UI boundary:** `VideoPlayer` supplies start/end milliseconds and progress callbacks. Trim buttons capture the current playback position, and job status is rehydrated when the player mounts.

## Scope

1. Add DB v17 and the persistent video-transcode queue with FIFO, per-item dedupe, progress persistence, failure records, and single-flight execution.
2. Extend tested launch recovery to the new table and invoke video-queue recovery at app launch.
3. Add trim validation and unit tests, including full-length exports, clamped bounds, invalid ranges, and persisted adjustment parsing.
4. Add Set start / Set end / Clear trim controls, derived-file sharing, and rehydrated export state in the player.
5. Omit `endMs` for full-length native jobs; read `MediaFormat.KEY_ROTATION`; use the correct external-texture shader declaration.
6. Keep original media, backup format, story encoding, and other queue behavior unchanged.

## Verification

- Unit/integration tests for trim validation, migration v17, enqueue/dedupe, failure handling, output-already-done, and running-to-queued launch recovery.
- `npx tsc --noEmit`, `npx expo lint`, and `npx vitest run`.
- Compile `:story-encoder`, then run the normal non-clean prebuild and memory-capped release build for 1.4.2 / versionCode 31.
- Verify v2 signing, atomically publish, and verify live manifest/APK.
- Write `patch_fixed.md` only after those checks and release verification complete.

## Deferred QA

No device testing in this phase per admin instruction. Final E2E must cover adjusted export, unsupported-codec conversion, trim accuracy, audio remux, portrait rotation, derived-copy playback/share, process-kill recovery, and original-file integrity.
