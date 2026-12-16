# 1.4.0 — Video player & media settings: fix record

- **Version:** 1.4.0 (`versionCode` 29, `runtimeVersion` 1.4.0)
- **Released:** 2026-12-16 via the Tailscale update server
  (`PVVault-1.4.0-29.apk`, sha256 `39328aef…cf8`, 135,698,154 bytes)

## What shipped

All three phases of `docs/v1.4/plan.md` with the admin decisions of
2026-12-16 (Path A native GL renderer, DB v16 persistence, background
audio deferred/off, transcode = bake-in + convert + trim):

- Video & Image settings sections, fully wired (no dead toggles).
- Aspect fits + fixed ratios (video & image), per-video overrides.
- Per-video adjustments + presets via the new `modules/video-player`
  GL path (expo-video remains the no-adjustment default), resume
  positions, buffering control, honest decode-error state with a
  runtime codec probe.
- Transcoder in the story-encoder module: bake adjustments to H.264
  (≤4K; admin correction — the Nord decodes 4K/8K, playback uncapped),
  codec-convert, trim; derived copies toggleable in the player.

## Verification evidence

- `npx tsc --noEmit` ✓, `npx expo lint` ✓, `npx vitest run` ✓
  (330 tests, incl. new media-core suite and DB v16 assertions).
- Gradle `:video-player`, `:story-encoder`, `:app` compile ✓;
  release build via the 4 GiB scoped command ✓ (Metro cache warmed
  standalone after two scope OOM-kills at the bundle stage).
- `apksigner verify` — v2 ✓, release cert CN=PVVault.
- AdjustedVideo classes confirmed present in the release APK dex.
- Published atomically; live `update.json` serves versionCode 29 with
  matching sha256/sizeBytes; APK URL HEAD → 200.

## Pending (device QA by operator)

On-device testing on the Nord starts at publish: GL frame pacing at
1080p/4K, thermal soak, the 58-minute regression clip (seek/resume),
transcode output sanity (incl. container-rotation clips), and the
codec-probe output. Findings land in the next patch increment
(`docs/v1.4/1.4.1/`).
