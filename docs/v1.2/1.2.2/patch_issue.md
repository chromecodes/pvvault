# Patch issue — Stuck dim scrim after closing sheets; popup-close OOM (1.2.2)

**Patch:** 1.2.2 (from 1.2.1 / `versionCode` 12)
**Type:** bug
**Status:** closed — code shipped in commit `189b457` but **no 1.2.2 APK was
ever built**; the fixes first shipped in the 1.2.3 build (`versionCode` 14).
See [patch_fixed.md](./patch_fixed.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: this patch predates the patch-version docs rule. The three
> files in this folder were reconstructed on 2026-12-14 from git history
> (`189b457`), `CHANGELOG.md`, and `docs/v1.2/logs/` (ERR-101/ERR-102,
> build log), not written during the patch.

---

## 1. Expected behavior

- Dismissing a modal sheet (sort menu, folder picker, enhance sheet, merge,
  export, text input) fades the sheet out and leaves no residue over the app.
- Closing popups in the image viewer (Info, sort menu, overlays) must not
  accumulate memory; rapid open/close cycles stay within the Java heap.

## 2. Actual behavior (night session 2026-12-13 on the Nord, build 1.2.0-11)

- **ERR-102 — gray screen after closing overlay sheets** (Android 15 /
  ColorOS): the custom Reanimated exit animation raced the native `Modal`
  dismissal, leaving the dim scrim stuck over the whole screen.
- **ERR-101 — popup-close OOM crashes (the critical one)**: 4 fatal
  `java.lang.OutOfMemoryError` crashes, each exhausting the 402 MB Java heap
  inside React Native Fabric mount/frame paths when closing popups. Live GC
  capture measured **~90 MB of Java-heap garbage per viewer/popup cycle**;
  the cause was `ViewerModal` mounting one `Animated.View` per vault item
  (~8.7k on the real vault), all re-diffed on every swipe and close.

## 3. Root causes

- ERR-102: custom exit animation vs. native `Modal` window dismissal race.
- ERR-101: per-item Reanimated style registrations and a close-time Fabric
  mount storm over the full item count.

## 4. Defects fixed under this patch

- ERR-102 fixed in commit `189b457` (this patch): `useSheetMotion` dismisses
  modal-mounted sheets immediately and lets the native
  `animationType="fade"` own the transition; non-modal animations unchanged.
- ERR-101's fix (far pager pages become inert plain `View`s, only the ±2-page
  active window is animated) spans `189b457`'s session but the pager change
  landed in `bd5e3a7` (1.2.3); see [1.2.3](../1.2.3/patch_issue.md) and
  ERR-101 in `docs/v1.2/logs/error-log.md`.
