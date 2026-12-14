# Patch fixed — Immediate modal-sheet dismissal + pager windowing (1.2.2)

**Patch:** 1.2.2
**Committed:** 2026-12-13 (commit `189b457`)
**Version name:** `1.2.2` · **versionCode:** `13` — **never published; no APK built**
**Disposition:** superseded by the 1.2.3 build (`versionCode` 14) started the
same morning; all 1.2.2 fixes first shipped in `PVVault-1.2.3-14.apk`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)

> Backfill note: this record was written on 2026-12-14 from git history,
> `CHANGELOG.md` and `docs/v1.2/logs/` after the patch-version docs rule was
> adopted. The patch itself predates the rule.

---

## 1. What was fixed

- **ERR-102 (gray screen / stuck dim scrim)** — modal-mounted sheets now
  dismiss immediately and the native `Modal` fade owns the close transition
  (commit `189b457`).
- **ERR-101 (popup-close OOM)** — the far-pager inert-`View` windowing fix
  belongs to this patch's session but landed in `bd5e3a7` and first shipped in
  the 1.2.3-14 APK (see [1.2.3](../1.2.3/patch_fixed.md)).

## 2. Why no 1.2.2 release exists

From `docs/v1.2/logs/build-log.md`:

> 1.2.2 committed 04:24 (immediate modal dismissal, ERR-102) but never built —
> superseded the same morning by the 1.2.3 work.

Release-line table (same file):

| Version | Code | Commit | APK size | sha256 | Channel |
|---|---|---|---|---|---|
| 1.2.2 | 13 | `189b457` | — | — | **never built** (folded into 1.2.3) |

The folder is closed so the next-patch locator logic sees a settled history;
no `versionCode` 13 build was ever published to the update server.

## 3. Verification

- ERR-102: verified on device after the 1.2.3-14 install (no stuck scrim
  recurrence recorded in the logs).
- ERR-101: verified via live GC-capture profiling on the Nord — per-cycle
  mount work cut by ~99.9%; no OOM recurrence after 1.2.3-14
  (`docs/v1.2/logs/error-log.md`).
- Gate outputs for the `189b457` tree were not captured in the logs (logging
  discipline started at 1.2.3).
