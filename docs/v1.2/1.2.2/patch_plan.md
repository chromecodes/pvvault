# Patch plan — Immediate modal-sheet dismissal + pager windowing (1.2.2)

**Status:** closed — implemented in commit `189b457`; **never released as its
own APK** (folded into the 1.2.3 build). Evidence in [patch_fixed.md](./patch_fixed.md)
**Target release:** 1.2.2 — patch (bug fix; `versionCode` 13, unpublished)
**Issue:** [patch_issue.md](./patch_issue.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: reconstructed on 2026-12-14 from git history and
> `docs/v1.2/logs/`; the patch predates the docs rule.

---

## 1. Scope

- Stop the gray-scrim race on modal sheet close (ERR-102).
- Kill the popup-close OOM mount storm (ERR-101) by animating only the active
  pager window.

## 2. Design

- `useSheetMotion` (`src/components/motion.tsx`): modal-mounted sheets dismiss
  immediately; the native `Modal` `animationType="fade"` owns the close
  transition. Touches: `ExportSheet`, `FolderPickerModal`, `GalleryScreen`,
  `MergeSheet`, `TextInputModal`, `ViewerModal`.
- Pager windowing in `ViewerModal`: far pages render as inert plain `View`s;
  only ±2 pages around the active page stay animated.

## 3. Phases

1. Commit `189b457` — immediate modal dismissal (ERR-102) + `versionCode` 13.
2. Pager windowing fix (ERR-101) — landed in `bd5e3a7` (1.2.3) after the same
   session; first shipped in the 1.2.3-14 APK.
3. 1.2.2 build/release — **superseded**: the 1.2.3 work started the same
   morning, so no 1.2.2 APK was ever built; `versionCode` 13 was never used by
   a published build.

## 4. Tests / acceptance criteria

- No stuck scrim after dismissing each modal sheet on Android 15 / ColorOS.
- Popup close cycles stay flat in the Java heap (verified live via GC logs on
  the Nord; see ERR-101 in `docs/v1.2/logs/error-log.md`).
- Release gates before any build.
