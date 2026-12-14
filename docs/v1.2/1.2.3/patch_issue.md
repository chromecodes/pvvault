# Patch issue — Enhanced versions lost; popup-close OOM; update-server 502 (1.2.3)

**Patch:** 1.2.3 (from 1.2.1 / `versionCode` 12 — 1.2.2 was never built)
**Type:** bug + defect class (durability / cleanup / release infrastructure)
**Status:** fixed in 1.2.3 (`versionCode` 14) — see [patch_fixed.md](./patch_fixed.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: this patch predates the patch-version docs rule. The three
> files in this folder were reconstructed on 2026-12-14 from git history
> (`bd5e3a7`), `CHANGELOG.md` and `docs/v1.2/logs/` (ERR-101, ERR-104–106,
> build log), not written during the patch.

---

## 1. Expected behavior

- A finished 2× Enhance output survives app restarts and cache clears; the
  viewer can toggle original ⇄ enhanced; the displayed version can be shared;
  backups carry enhanced versions.
- Deleting a vault item removes all of its files, including the enhanced
  output; the upscale queue's orphan sweep actually deletes orphans.
- Closing viewer popups cannot exhaust the Java heap (ERR-101, opened in the
  1.2.2 session — [1.2.2](../1.2.2/patch_issue.md)).
- The self-hosted update server survives host reboots (ERR-106).

## 2. Actual behavior

- **Enhanced outputs were disposable cache artifacts**: any cache clear or
  restart silently discarded the (minutes-long) upscale result; the viewer
  only offered a one-way "tap to revert" chip; no share of the enhanced
  image; backups ignored `enhanced/`.
- **ERR-104** — `deleteItemFiles` left the enhanced output behind.
- **ERR-105** — the upscale queue's orphan sweep was a silent no-op: inverted
  guard `if (child instanceof File) continue;` skipped every file.
- **ERR-101** — 4 popup-close `OutOfMemoryError` crashes on the Nord
  (~90 MB Java-heap garbage per viewer/popup cycle; one `Animated.View`
  mounted per vault item, ~8.7k). The 1.2.2 session's modal-dismiss fix
  (`189b457`) was still unreleased; the pager-windowing fix belonged here.
- **ERR-106** — update server returned HTTP 502 after a host reboot: the
  server was a hand-started terminal process that died with the reboot while
  the `tailscale serve` route stayed up.

## 3. Root causes

- Enhanced outputs written to the wiped-with-cache dir and treated as
  ephemeral everywhere (viewer, backup, delete, sweep).
- `cleanupOrphans` condition inverted; enhanced path unknown to
  `deleteItemFiles`.
- Per-item Reanimated registrations + close-time Fabric mount storm (ERR-101).
- Release infrastructure dependent on a login shell (ERR-106).
