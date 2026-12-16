# 1.4.0 — Video player & media settings: issue

Source plan: `docs/v1.4/plan.md` (admin-approved minor release).

## Expected vs actual

Expected: configurable video player and image viewer — real settings
sections, aspect control, resume, buffering, per-video adjustments,
honest decode errors, and a transcode/export path.

Actual (1.3.8): capable-but-fixed players. Constants hardcoded in
`VideoPlayer.tsx` (seek ±10s, zoom cap 4×, `contentFit="contain"`,
speed not persisted, no resume/loop/autoplay settings, no buffering
control), chrome auto-hide fixed at 3s in `ViewerModal.tsx`,
`ZoomableImage` zoom cap 5× / fit contain with no settings, no
per-video persistence, unsupported files fail to a frozen/black frame,
and no general transcode/trim/export exists.

## Root causes

- `expo-video` SDK 58 `VideoView` exposes no colour/effect API and no
  codec-preference API — adjustments need a native GL render path.
- Player behaviour constants live in component code, not in the
  encrypted settings KV.
- No DB storage for per-video state (resume position, adjustments,
  aspect/speed overrides).

## Admin decisions (2026-12-16, plan §9)

1. Renderer: **Path A** — new native GL module (`modules/video-player`),
   Media3/ExoPlayer decoding to an OES texture, GLES shader applies
   adjustments. Expo-video path stays the fallback/default when no
   adjustment is active or the native view is unavailable.
2. Persistence: **DB v16** `video_adjustments` table (additive).
3. Background audio: **deferred**, setting present and off.
4. Aspect default: Contain/Original (assumed yes in plan).
5. Transcode scope: **all** — bake-in + codec-convert + trim in 1.4.2.

## Defects/scope found during implementation

- None beyond the plan audit; device QA (Nord frame pacing, thermal
  soak, 58-min regression clip) remains pending — see patch_plan.md.
