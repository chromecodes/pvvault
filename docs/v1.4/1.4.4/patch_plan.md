# 1.4.4 — Diagnostics pathway + wipe fix: plan

## Scope

1. Log pathway: `saveDiagnosticsToExternalFile()` (JS) → System settings
   "Save log on device" button. First save picks a folder via SAF (e.g.
   Downloads, uri persisted in settings); each save writes a timestamped
   `pvvault-diag-<ts>.log` there. Pull with:
   `adb pull /sdcard/Download/pvvault-diag-<ts>.log`
   (App-specific external dir was tried first and is blocked by
   expo-file-system's permission layer — "Missing 'READ' permission".)
2. Read the full diag log from the Nord; pinpoint what the wipe blocked on
   (queue/sweep/gallery-load spans around the wipe attempt).
3. Wipe fix (final shape after step 2; expected elements):
   - Stop/cooperatively cancel background writers first (import pump,
     embedding sweep/backfill, upscale runner, transcode queue) so the wipe
     is not queued behind them and nothing re-inserts rows mid-wipe.
   - DB-first order: clear items + all queue/derived tables (incl.
     `video_transcode_queue`) in one transaction, then `bump()` so the UI
     empties immediately, then delete files/`vaultDir`, then clear cache.
   - Diag spans per wipe step (start/end/fail with counts) so a hung wipe
     is diagnosable from the log pathway above.
4. Gates: `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`; scoped
   release build (4 GiB), `apksigner verify`, atomic publish, live
   manifest verify.
5. Device QA (Nord, wireless adb, `adb install -r`): save log → `adb pull`
   succeeds and contains today's entries; run Delete entire vault on the
   QA test vault → completes promptly, gallery 0 items, Storage caches
   0 B, `dumpsys diskstats` app cache ~0. Write `patch_fixed.md` after.
