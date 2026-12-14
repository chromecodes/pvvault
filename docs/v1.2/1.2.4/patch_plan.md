# Patch plan — Background keepalive, memory limiter, viewer decode/zoom (1.2.4)

**Status:** implemented — release 1.2.4 (`versionCode` 15); evidence in
[patch_fixed.md](./patch_fixed.md)
**Target release:** 1.2.4 — patch (feature + stability; `versionCode` 15)
**Issue:** [patch_issue.md](./patch_issue.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: reconstructed on 2026-12-14 from git history (`2450944`,
> `175c7e7`, `11feedb`, `deca3c5`) and `CHANGELOG.md`; the patch predates the
> docs rule.

---

## 1. Scope

Keep long-running work alive in the background, park it under memory
pressure, fix the viewer's decode/zoom behavior, prove favorites persistence,
and script the release pipeline. Requires a new native build (not an OTA
update) because of the new native module.

## 2. Design

- **Background keepalive**: new local native module `modules/background-keepalive`
  (persistent `dataSync` foreground-service notification with live progress)
  + a refcounted coordinator `src/lib/background-keepalive.ts`: started when
  the first queue acquires it, stopped when the last drains. Settings →
  Background work links to battery-optimization exemption / notification
  settings. Wired into imports, indexing, story build/encode, batch and
  viewer enhance (`import-queue.ts`, `embeddings.ts`, `stories.ts`,
  `encoder.ts`, `upscale-queue.ts`, `upscale.ts`).
- **Memory limiter**: `src/lib/memory-limiter.ts` — native memory snapshot +
  system memory warnings; work streams park at their next boundary under
  pressure; story building bounds its SQL load to device RAM; tile pacing
  parks like a thermal stop; viewer Enhance refuses with a notice.
- **Viewer decode/zoom**: render via `expo-image` (Glide downsampling,
  native/graphics memory) with a wrapping `Animated.View` for gestures
  (`2450944`); focal-point pinch `t' = f + k·(t − f)` with incremental,
  pointer-count-guarded pan (`11feedb`).
- **Favorites round-trip test**: real `db.ts` against file-backed SQLite,
  simulated process kill (abandoned handles, WAL replay) (`175c7e7`).
- **Pipeline**: `scripts/build-release-apk.sh`; rewrite of
  `docs/v1.0/deployment-and-updates.md`; update-manifest example; remove the
  obsolete `plugins/with-tailscale-cleartext.js` (allow-list already
  consolidated in `with-vault-security` since `530e0ee`).

## 3. Phases

1. Native keepalive module + coordinator + queue wiring (`deca3c5`).
2. Memory limiter + stream parking (`deca3c5`).
3. Viewer: expo-image decode (`2450944`), focal zoom (`11feedb`).
4. Favorites persistence test (`175c7e7`).
5. Pipeline scripts + docs (`deca3c5`); version bookkeeping
   (`1.2.3` → `1.2.4`, versionCode 15), CHANGELOG, build, publish.

## 4. Tests / acceptance criteria

- All gates green before build (`tsc`, `expo lint`, `vitest`).
- New: favorites round-trip across simulated process kill passes.
- Backgrounded imports/enhance keep making progress with the notification
  visible; memory-limited device parks work instead of crashing.
- 12 MP browsing stays flat on the Java heap; zoom follows the fingers.
