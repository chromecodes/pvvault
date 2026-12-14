# Patch issue — Background work killed; memory pressure; viewer OOM & zoom (1.2.4)

**Patch:** 1.2.4 (from 1.2.3 / `versionCode` 14)
**Type:** feature + bug (stability class: memory & lifecycle)
**Status:** fixed in 1.2.4 (`versionCode` 15) — see [patch_fixed.md](./patch_fixed.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: this patch predates the patch-version docs rule. The three
> files in this folder were reconstructed on 2026-12-14 from git history
> (`2450944`, `175c7e7`, `11feedb`, `deca3c5`), `CHANGELOG.md` and
> `docs/v1.2/logs/error-log.md` (ERR-107), not written during the patch.

---

## 1. Expected behavior

- Imports, image indexing (embeddings + search), story building/encoding and
  batch/viewer enhancement keep running when the app is backgrounded or the
  screen goes off, with visible progress.
- Background work yields under real device memory pressure instead of
  crashing (OOM / LMK kill).
- The viewer decodes images at display size, not full resolution; zooming
  anchors at the fingers' midpoint; a favorite toggled before a process kill
  is still set after relaunch.
- Release builds and publishing follow a scripted, documented pipeline.

## 2. Actual behavior

- **Background work died on backgrounding/screen-off**: all long-running
  queues were foreground-only; the OS froze or killed the process mid-job.
- **No memory-pressure awareness**: imports/indexing/stories/enhance
  continued allocating under device memory pressure and could be killed by
  the low-memory killer.
- **ERR-107 — viewer OOM from full-resolution decodes**: React Native's
  `Image` decoded the entire photo into a software bitmap on the Java heap
  (~48+ MB per 12 MP shot, independent of display size) — a separate OOM
  source from ERR-101's mount storm.
- **Zoom anchored at the view center**: pinching into a corner drifted the
  image away from the fingers; one-finger pan was applied as absolute
  translation and could jump when the pointer count changed mid-gesture.
- **Favorites persistence unproven**: no test covered a favorite toggle
  surviving a process kill (WAL replay).
- **Build/pipeline gaps**: release steps were manual and under-documented
  (`docs/v1.0/deployment-and-updates.md` pre-rewrite; no
  `scripts/build-release-apk.sh`; stale cleartext plugin file).

## 3. Root causes

- No foreground-service lifecycle for the app's own queues; no refcounting
  between independent work streams.
- No device-memory signal plumbed into the TS work loops.
- `ZoomableImage` used RN `Animated.Image` (full decode, center anchoring,
  absolute pan).
- No WAL-replay test harness for `db.ts`.
