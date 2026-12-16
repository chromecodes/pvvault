# 1.4.0 — Video player & media settings (plan)

> **Status:** plan — not yet implemented. Decisions needed are listed in §9.
> **Baseline:** PVVault 1.3.7, `versionCode` 27, Expo SDK 58, DB v15
> **Release target:** 1.4.0 (minor feature release, per admin instruction),
> followed by 1.4.x patches per phase
> **Scope discipline:** playback, adjustments/effects, aspect handling, and
> their settings. Vault encryption, backup format evolution (additive only),
> the enhance (image upscale) pipeline, and story encoding behaviour stay
> as-is unless a phase explicitly extends them.

## 1. Release decision

1.4 is the **media playback release**: turn the current capable-but-fixed
video player and image viewer into configurable players.

1. A real **video player core**: tuned decoding/buffering, resume, loop,
   speed memory, honest error states for unsupported files.
2. **Adjustments & effects** per video (brightness, contrast, saturation,
   warmth, rotation/flip, aspect), persisted per item, with presets.
3. **Aspect-ratio control** (fit modes + fixed ratios) for video and image
   viewing, global default + per-video override.
4. **Dedicated settings sections**: **Video** and **Image**, each with
   sensible defaults, replacing today's hardcoded constants
   (double-tap seek 10s, controls auto-hide 3s, zoom cap 4×, preload ±1,
   enhanced-display preference).

Explicit admin instruction for this minor release supersedes the
patch-only docs rule for the 1.4 line (per AGENTS.md). Phases ship as
1.4.0 → 1.4.x patches; this folder holds the feature plan, phase records
land in `docs/v1.4/<X.Y.Z>/` patch folders as work ships.

## 2. Current-state audit (verified in code)

| Area | Today |
|---|---|
| Decoder | `expo-video` 58.0.14 (Media3/ExoPlayer on Android). `contentFit="contain"` hardcoded; `nativeControls={false}`; custom gestures. `BufferOptions.preferredForwardBufferDuration` exists (Android default 20s) but is unused. No codec-preference API in SDK 58 types — decoder choice is Media3's (hardware-preferred). |
| Player UX | Tap toggles chrome, double-tap sides seek ±10s, horizontal swipe scrubs (1.3.7), left/right vertical drags = brightness/volume HUD, pinch zoom 1–4×, speed cycle 0.5–2× (not persisted), rotate lock, seek bar, centre play/pause. Auto-hide 3s during playback (1.3.7), bottom chrome lifted clear of Info (1.3.6). |
| Encoder | Custom native `StoryEncoder` module (MediaCodec + MediaMuxer + EGL/GLES20): encodes image stories to 1080×1920 H.264 MP4s with progress events, thermal/memory pacing via the queue, size-capped pruning. **No general video transcode/trim/export exists.** |
| Image viewer | `ZoomableImage` (expo-image, contain): pinch/pan/double-tap zoom, swipe-down dismiss. No adjustments, no per-image fit choice. Neighbour preload ±1 (1.3.3); enhanced display prefers user pick else highest scale (1.3.4). |
| Settings | Six destinations (Appearance, Library & stories, Enhance, Privacy & backup, Storage, System). Preferences persist in the encrypted settings KV (`getSetting`/`setSetting`, serialized writes), parsed fail-safe in feature modules (enhance/storage patterns). |
| Persistence | SQLCipher DB v15, additive `user_version` migration ladder in `db.ts`. Backup dumps items/folders/settings/story pins/orders; restore must tolerate older backups. |
| Device target | OnePlus Nord AC2001 (Snapdragon 765G, Adreno 620, 12 GB RAM): hardware H.264/HEVC/VP9 decode expected; AV1 likely software-only — must probe `MediaCodecList` on-device rather than assume. |

## 3. Decoder plan

Keep **Media3 via expo-video** as the playback decoder for 1.4.0 (proven,
hardware-accelerated, huge codec surface). Work items:

1. **Buffering control**: expose `preferredForwardBufferDuration`
   (chips: 10s / 20s / 40s) from Video settings; applies per player instance.
2. **Codec probe at runtime**: enumerate `MediaCodecList` (via a small
   addition to an existing native module or `expo-video`'s codec info if
   exposed) and cache a capability summary for the error state and the
   transcode planner (e.g. “AV1: software only — playback may stutter”).
3. **Honest error states**: unsupported/corrupt files surface the decoder's
   reason (codec, resolution, bitrate when known) with actions: *Retry*,
   *Transcode a compatible copy* (Phase 3), *Delete file*. Never a frozen
   black frame (current missing-file pattern extended to decode failures).
4. **Resume**: per-video position persisted (see §6); opening a video
   resumes within 2s of the saved position when the setting is on.
5. **Explicitly deferred**: custom MediaCodec playback renderer (only if
   the adjustment spike in §5 chooses the GLES path — then decode stays
   Media3, rendering changes, decoder doesn't); background audio/lock-screen
   controls (privacy model conflict — see §9 decision); PiP (evaluate
   after, own patch).

## 4. Encoder plan (transcode/export)

Extend the existing native encoder module rather than starting over — it
already owns MediaCodec encode, MediaMuxer, EGL/GLES compositing, progress
events, and the thermal/memory pacing integration:

1. **Phase 3 (1.4.2)**: general transcode job reusing the upscale-queue
   pattern (single-flight, persisted jobs, tile→segment progress):
   decode (MediaCodec/Media3 extractor) → optional GL adjustment pass →
   H.264 encode (+ audio copy when stream-compatible, else AAC re-encode
   or silent-with-warning). Outputs are *derived* files beside enhanced
   images (`<id>.adj.mp4` style naming, originals untouched), toggleable
   like enhanced versions.
2. Use cases in scope: bake adjustments/effects into a shareable copy;
   convert unsupported codecs (e.g. AV1/VP9-heavy files) to H.264 for
   compatibility; trim (start/end) with keyframe-accurate re-encode for
   short clips.
3. Explicit non-goals for 1.4: multi-format containers beyond MP4,
   HDR metadata handling beyond tone-mapping passthrough behaviour of the
   OS pipeline, subtitle streams (listed as future work).

## 5. Adjustments & effects (the hard part — phased honestly)

`VideoView` exposes **no colour/effect API** in SDK 58, so adjustments
need a render path. Options, with a decision gate after a time-boxed spike:

| Path | Idea | Cost/risk |
|---|---|---|
| **A. Native GL renderer module** (new `modules/video-player`) | Media3 `Player` on a `TextureView`/`SurfaceView` fed by a custom `VideoRenderer` (GLES shader: brightness/contrast/saturation/warmth/hue, crop uniforms). Full control incl. frame-stepping & scrub thumbnails. | Largest build: owns surface lifecycle, audio focus, PiP later. Weeks of native work; thermal care on 765G. |
| **B. Media3 Effects on a forked player** | Keep ExoPlayer, apply `androidx.media3.effect` (`RgbAdjustmentEffect`-style chains) via `setVideoEffects` inside a thin custom module wrapping Media3 directly. | Medium: still a new module surface; effect availability varies by Media3 version (1.8 in SDK 58 — verify `RgbAdjustmentEffect` presence at spike time). |
| **C. Overlay approximations** | Brightness via dim overlay (exists), warmth/cool via tint overlays, “mono” via desaturation impossible — only dim/tint. | Ship-fast but dishonest for contrast/saturation; rejected as the final design, acceptable only as a 1.4.0 stopgap if A/B slip. |

**Plan**: 1.4.0 ships settings + aspect/rotation/resume/buffering with the
current renderer (adjustment *controls* present but only brightness-dim
wired, others disabled with “coming in 1.4.1” — better: hide adjustments
until the pipeline lands). A spike (≤2 days) picks A vs B with a measured
prototype on the Nord (frame cost at 1080p, thermal soak). 1.4.1 lands the
chosen pipeline + per-video adjustments + presets. 1.4.2 wires the same
shader into the transcoder bake-in (§4).

Adjustments model (per video, persisted): brightness −1..1, contrast
0.5..1.5, saturation 0..2, warmth −1..1, rotation 0/90/180/270, flip H/V,
preset name. Presets: None, Vivid, Warm, Cool, Mono, Cinema (initial set,
data-driven).

## 6. Settings sections & defaults

Both sections follow the existing primitives (groups, fields, ChipRow,
switch rows) and the fail-safe parsing pattern of Enhance/Storage
settings (invalid stored values → defaults, never crash).

### Video settings (new destination `video`, App group)

| Setting | Options | Default |
|---|---|---|
| Default speed | 0.5× / 1× / 1.5× / 2× | 1× |
| Autoplay on open | on/off | on (current) |
| Loop playback | on/off | off (current) |
| Resume last position | on/off | on |
| Controls auto-hide | 2s / 3s / 5s / Never | 3s |
| Double-tap seek step | 5s / 10s / 15s | 10s |
| Swipe-seek sensitivity | Low / Standard / High (½ duration per full swipe at Standard) | Standard |
| Forward buffer | 10s / 20s / 40s | 20s (Media3 default) |
| Default aspect | Original (contain) / Fill (cover) / Stretch | Original |
| Background audio | on/off | **off** (decision §9) |

### Image settings (new destination `image`, Library group)

| Setting | Options | Default |
|---|---|---|
| Default fit | Contain / Cover | Contain (current) |
| Maximum pinch zoom | 3× / 4× / 5× | 4× |
| Chrome auto-hide (images) | Never / 3s / 5s | Never (1.3.0 design) |
| Neighbour preload | Off / ±1 / ±2 | ±1 (current) |
| Enhanced display preference | Highest / ×2 / ×4 / Original | Highest (current) |

Per-video overrides (adjustments, aspect, rotation, speed, resume
position) live in a new additive DB table `video_adjustments` (DB v16),
keyed by item id, excluded from backup restore until the backup format
gains a section (old backups still restore; new backups preserve the table
only if the format bump is accepted in its phase).

## 7. Aspect ratio changes

- `contentFit` (`contain` / `cover` / `fill`) covers the common cases
  natively (1.4.0).
- Fixed ratios (1:1, 4:3, 16:9, 21:9, “Original”) via JS-side stage sizing:
  compute the largest rect of the target ratio inside the stage and size
  the `VideoView` container to it (pure, unit-testable geometry in the
  same style as `fast-scroll`/`upscale-core`).
- Rotation metadata respected by default; manual rotation override in the
  player menu rotates the stage (with portrait/landscape lock interplay
  already handled by the Rotate control — rework to compose, not conflict).
- Image viewer gains the same fit choices via `expo-image` contentFit plus
  the shared aspect-stage helper where a fixed ratio is chosen.

## 8. Phases & gates

| Phase | Ships as | Contents | Exit gate |
|---|---|---|---|
| 0 | docs only | this plan, codec probe on Nord recorded | probe output in patch notes |
| 1 | 1.4.0 | Video + Image settings sections w/ defaults wired (buffering, seek step, auto-hide timeout, autoplay/loop/resume, image fit/zoom cap/preload/enhanced prefs); aspect fits (contain/cover/fill + fixed ratios); DB v16 + resume positions | settings persist across restart; image regression clean; resume works on a >1min clip |
| 2 | 1.4.1 | Adjustment pipeline (spike-decided A/B), per-video adjustments + presets, player adjustments menu | 1080p30 playback holds frame pacing on 765G; adjustments persist per video; thermal soak 10 min without park-loop |
| 3 | 1.4.2 | Transcoder jobs (bake adjustments, codec-convert, trim), derived-file toggle/share | converted output plays in stock players; originals untouched; queue survives restart |

Every phase: `tsc` + lint + vitest green, device QA on the Nord
(incl. the existing 58-minute vault video as the long-form regression
clip), build under `MemoryMax=4G`, atomic publish, patch folder per the
docs workflow.

## 9. Decisions needed from the admin

1. **Renderer path** — approve the ≤2-day A/B spike (§5) before committing
   to the native GL module vs Media3-effects fork.
2. **Per-video persistence** — DB v16 `video_adjustments` table (affects
   backup format eventually) vs settings-KV-only globals for 1.4.0.
3. **Background audio** — in scope for 1.4.x (with app-lock/privacy copy)
   or explicitly deferred?
4. **Aspect default** — keep Contain/Original as default (assumed yes).
5. **Transcode scope** — bake-in + convert + trim all in 1.4.2, or trim
   deferred to 1.5?

## 10. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Custom GL renderer destabilises playback (the 1.2.6 modal-gesture class of bug) | Spike first on a branch; keep expo-video path switchable until parity; device QA matrix per codec class before default-on |
| Thermal throttling on long/4K clips (765G) | Existing pacing infra; software-decode warnings from the codec probe; 1080p cap for adjustment pipeline v1 with honest UI copy |
| DB migration regression | Additive-only v16; backup/restore round-trip tests; old backups still load |
| Scope creep into a full editor | Non-goals explicit (§1, §4.3); trim/effects are the line |

## 11. Definition of done (1.4 line)

- [ ] Video & Image settings sections exist, persist, and every control is wired to real behaviour (no dead toggles)
- [ ] Swipe-seek, double-tap seek, seek bar, speed, rotate all compose without pager/gesture conflicts
- [ ] Aspect fits + fixed ratios work for video and image; per-video overrides persist
- [ ] Adjustments + presets apply in real time and survive restart (per video)
- [ ] Unsupported-codec files show an actionable error; transcode path converts them
- [ ] 58-minute vault video regression passes (seek accuracy, resume, no thermal park-loop)
- [ ] All gates green per phase; patch folders closed per phase
