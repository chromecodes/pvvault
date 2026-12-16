# 1.4.0 — Video player & media settings: plan

## Scope (all phases of docs/v1.4/plan.md, decisions applied)

### Phase 1 (1.4.0) — settings, aspect, resume, buffering
- `src/lib/media-core.ts` (pure): settings types/defaults + fail-safe
  parsers, adjustment model + presets + clamping, aspect geometry.
- `src/lib/media-settings.ts`: Video/Image settings persisted in the
  encrypted settings KV; React hooks for screens/players.
- DB v16: `video_adjustments` table + accessors in `db.ts`
  (per-video adjustment/aspect/speed/resume; rows deleted with items).
- Settings screens `video.tsx` / `image.tsx` + destinations wiring.
- `VideoPlayer`: settings-driven loop/autoplay/speed/buffer/seek-step/
  swipe sensitivity/contentFit/fixed-ratio stage/resume/error state.
- `ZoomableImage`: settings-driven fit + zoom cap; `ViewerModal`:
  settings-driven chrome auto-hide (video timer, image optional).

### Phase 2 (1.4.1) — adjustment pipeline (Path A)
- New local Expo module `modules/video-player (`AdjustedVideoView`):
  TextureView + ExoPlayer → OES SurfaceTexture → GLES shader
  (brightness/contrast/saturation/warmth) → view surface. Reactive
  props (source, playing, rate, seek, volume, adjustments, fit) and
  position/error events. Runtime codec probe (`probeCodecs`).
- Player adjustments panel: sliders, presets, rotation/flip/aspect,
  persisted per video; GL view used when adjustment is non-identity
  and the native view is available, expo-video otherwise (rotation/
  flip also applied as JS transforms so they compose in both paths).

### Phase 3 (1.4.2) — transcode/export
- `StoryEncoder.transcodeVideoAsync` added to the existing native
  module: MediaExtractor/MediaCodec decode → same GLSL adjustment
  pass → H.264 encode, audio passthrough copy with trim offset,
  start/end trim, progress events. Output capped at 4K (3840 long edge;
  admin correction 2026-12-16: the Nord decodes 4K, and 8K once — the
  1080p cap in the source plan §10 is lifted for playback (never capped)
  and raised to 4K for transcode, the encoder's practical ceiling);
  derived file `<itemId>.adj.mp4` beside the original's folder
  (`vaultDerivedDir`), originals untouched.
- JS `video-transcode.ts` wrapper (single-flight) + player UI:
  "Export adjusted copy" and error-state "Transcode compatible copy";
  derived copy can be played back in place of the original.

## Tests & acceptance
- Unit: pure parsers/clamps/presets/aspect geometry (`media-core`).
- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run` green.
- Native: gradle compile of `video-player` and `story-encoder`.
- Device QA on Nord AC2001 (frame pacing, thermal soak, 58-min clip,
  codec probe output) — **pending operator testing** from the 1.4.0
  publish (see `patch_fixed.md`). Background audio stays off/deferred.
