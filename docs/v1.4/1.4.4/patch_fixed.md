# 1.4.4 — Diagnostics pathway + vault wipe hangs: fixed

## Release

- Version: **1.4.4**
- `versionCode`: **33**
- Release date: **2026-12-18**
- APK: `PVVault-1.4.4-33.apk`

## Implemented

### Log pathway
- System settings → Diagnostics gains **"Save log on device"**: writes a
  timestamped `pvvault-diag-<ts>.log.txt` diagnostics export to a
  user-picked folder via SAF (uri persisted in settings), pullable with
  plain `adb pull /sdcard/<folder>/…` — no root, debuggable build, or
  share-sheet needed. (App-specific external dir was tried first;
  expo-file-system's permission layer rejects writes there.)

### Wipe hang — root causes (all reproduced on the Nord, then fixed)
1. **FTS5 trigger quadratic blowup (the hang):** `search_fts_ad` fires per
   deleted item and `item_id` is UNINDEXED, so each firing full-scans the
   FTS table — wiping 8,632 items is O(n²) scans with SQLCipher page
   re-decryption (>10 min at ~117% CPU in sqlite3_step, zero progress;
   files/rows/cache byte-identical after force-stop). Fix: `DELETE FROM
   search_fts` wholesale first in the same transaction.
2. **Diag flush stole transactions:** `insertDiagRows` used
   BEGIN…COMMIT every 3s on the shared connection and committed/rolled
   back other features' open transactions ("cannot commit - no transaction
   is active" on device). Fix: diag inserts are now plain autocommit
   inserts — no BEGIN anywhere near other transactions.
   (Exclusive transactions were tried and rejected: their separate
   connection has no SQLCipher key — "file is not a database".)
3. **Procedure shape:** wipe now cancels background writers
   (embedding backfill, upscale jobs, import jobs), clears derived state
   (incl. the previously-missing `video_transcode_queue`, story
   pins/orders/merges) and items+folders in DB transactions, bumps the UI
   to empty immediately, then deletes the vault dir recursively and clears
   the whole app cache. No per-item list/delete loop. Every step is
   diag-logged (`wipe` spans).

## Verification

- `npx tsc --noEmit` / `npx expo lint` — passed.
- `npx vitest run` — **31 files, 346 tests passed**.
- Release build — **BUILD SUCCESSFUL** inside the 4 GiB scope (one
  daemon-OOM retry, incremental).
- `apksigner verify` — v2, CN=PVVault.
- Live manifest — vc **33**, SHA-256
  `55b1adf9fe502fc5ca9f0b4602be951de45d86f0223f5b5b172981cf83b9e08f`,
  size **135724654**; matches local/published APK; HEAD 200.
- Device QA (Nord AC2001, wireless adb, `adb install -r`):
  - Log pathway: tapped Save log on device → picker → Allow → file pulled
    via `adb pull /sdcard/vault/pvvault-diag-*.log.txt` (92 KB, 1,100+
    lines), including the wipe spans of both failed attempts and the
    successful one (`vault wipe · end {"ms":7881}`).
  - Wipe of the 8,632-item + 1-video QA vault: completes in ~8 s (was:
    never). Gallery immediately 0 items; Storage shows Images/Videos/
    Enhanced/Thumbnails 0 B, Story cache 0 B, Other cache 0 B.
  - Final build relaunches cleanly into "Your vault is empty".

## Observed, separate (not in this patch)

One launch crashed with KeepAliveService
`ForegroundServiceDidNotStartInTimeException`; the same keepalive
"update refused" errors appear in every boot log since 1.4.3, so this
race pre-dates 1.4.4. Relaunch worked. Worth its own patch.
