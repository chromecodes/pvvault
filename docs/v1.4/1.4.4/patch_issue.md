# 1.4.4 — Diagnostics unreadable off-device + vault wipe hangs: issue

## Defect 1: no pathway to read the diagnostics log

Expected: the on-device flight recorder (`diag_log`, exported via System →
Copy log / Share log file) can be read off the device for diagnosis.

Actual: Copy log only reaches the clipboard (unreadable via adb shell on this
ROM); Share writes `Paths.cache/pvvault-diag.log` (app-private; release build
is not debuggable, so `run-as`/`adb pull` of the sandbox fails). In practice
the log could only be eyeballed through a paste-into-text-field hack,
truncated at 5,000 chars by accessibility dumps.

Fix: "Save log on device" writes a timestamped export to a user-picked
folder via SAF (e.g. Downloads; uri persisted) — readable via plain
`adb pull /sdcard/Download/...`, no root.

## Defect 2: vault wipe hangs, deletes nothing (admin repro + agent repro)

Expected: Privacy → Delete entire vault (double-confirm) empties files,
rows, caches; gallery shows 0 items; Storage caches read 0 B.

Actual (admin test, then agent repro on the Nord over wireless adb):
"Deleting vault…" spins ≥10 minutes; force-stop + relaunch shows count,
files and cache byte-identical (App Data 2,749,149,184 B and App Cache
1,043,050,496 B before/after). JS thread idle; one Kotlin thread at ~117%
CPU. Step markers (added for diagnosis, read back via the new log pathway)
pinpointed the hang inside `clearAllItems` — after cancels and
`clearDerivedState` (61 ms).

Root cause (confirmed): the FTS5 trigger `search_fts_ad`
(`DELETE FROM search_fts WHERE item_id = old.id`) fires per deleted item,
and `item_id` is UNINDEXED — each firing is a full scan of the FTS table.
Wiping 8,632 items is O(n²) full scans, with SQLCipher re-decrypting pages
as they are evicted between scans: effectively unbounded. Single-item
deletes were fine (one scan), which hid it. Fix: `DELETE FROM search_fts`
wholesale first in the same transaction (single pass; per-row trigger then
scans an empty table).

Secondary gaps found while tracing:
- `clearDerivedState()` never clears `video_transcode_queue` — queued
  transcode jobs would survive a wipe and resurrect on relaunch.
- The wipe flow emits no diag events, so a hung/slow wipe leaves no log
  evidence (see 1.4.3 patch_fixed note).

Acceptance: wipe completes promptly regardless of background queues;
rows + files + all caches (incl. transcode queue) are gone; gallery bumps
to empty immediately after the DB clear; every wipe step is diag-logged.
Exact hang point to be confirmed from the newly-readable log before the
wipe fix is finalized.
