# 1.4.2 — Persistent transcoder jobs and trim export: issue

## Expected vs actual

Expected: Phase 3 provides restart-safe transcoder jobs for adjusted copies, codec-compatible exports, and short-clip trims. Users can set trim bounds, start an export, leave or restart the app, and later play/share the derived MP4 while the original remains untouched.

Actual: 1.4.1 contains a native transcode method and an Export adjusted copy button, but exports run only as an in-memory single-flight promise. There is no persisted job record or launch recovery, no trim UI, and no progress restoration after reopening the player.

## Root causes and defects

- `src/lib/video-transcode.ts` keeps only one process-local `inFlight` promise. A process kill loses the job state and there is no launch pump for unfinished work.
- The export options are forwarded with `endMs: 0` when no end bound is supplied. Native code interprets zero as an actual end timestamp, so a normal full-length export can stop at the first frame instead of using the native no-bound default.
- `VideoPlayer` exposes no start/end trim controls and cannot show a persisted queued/running job after remount.
- The derived-copy toggle plays the exported MP4, but no action shares that derived file instead of the original.
- Native transcoding hardcodes container rotation to zero, so portrait videos with rotation metadata can be exported sideways.
- The transcoder's external decoder texture still uses the playback bug's old `sampler2D` / `GL_OES_texture_2d_from_external_texture` shader declaration instead of `samplerExternalOES` / `GL_OES_EGL_image_external`.
- The generic launch-recovery helper accepts only the import and upscale queue tables, so the video queue needs to be added to its tested table union.

## Acceptance

- A video export is persisted in the encrypted DB and strictly one native transcode runs at a time.
- Queued/running rows survive process restart; launch recovery requeues crash orphans and completed outputs become done without re-encoding.
- Trim start/end controls produce validated bounds; omitting the end bound exports the full source.
- Export progress and completion are visible after reopening the video, and the derived-copy toggle remains available.
- Original media is never modified; missing sources fail honestly.
- Container rotation and external OES sampling are correct in the native path.
- Static checks and native compilation pass. Device transcoding/E2E remains deferred to the final QA pass per admin instruction.
