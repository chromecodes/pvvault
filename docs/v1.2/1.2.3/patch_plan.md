# Patch plan — Preserved enhanced versions + OOM/pipeline fixes (1.2.3)

**Status:** implemented — release 1.2.3 (`versionCode` 14); verification and
release evidence in [patch_fixed.md](./patch_fixed.md)
**Target release:** 1.2.3 — patch (bug fixes + durability; `versionCode` 14)
**Issue:** [patch_issue.md](./patch_issue.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: reconstructed on 2026-12-14 from git history (`bd5e3a7`),
> `CHANGELOG.md` and `docs/v1.2/logs/`; the patch predates the docs rule.

---

## 1. Scope

Fold the unpublished 1.2.2 fixes into one released build, and close the
enhanced-version durability/cleanup defects plus the update-server outage
class. Also includes the 1.2.4-relevant `scripts/pvvault-update.service` and
deployment-doc groundwork for the systemd-managed update server.

## 2. Design

- **Durable enhanced versions**: outputs move from cache to the vault dir
  (`pvvault/enhanced/<id>.x2.jpg`). The viewer hydrates the version list from
  disk (no extra persistence layer); "revert chip" becomes an
  original ⇄ enhanced toggle; Share acts on the displayed version.
- **Backups**: `exportVaultBackup` includes `enhanced/` entries and counts
  them in the 600 MB guard; restore writes them back.
- **Delete/sweep correctness**: `deleteItemFiles` removes
  `enhanced/<itemId>.x2.jpg`; `cleanupOrphans` guard fixed
  (`if (!(child instanceof File)) continue;`) with the keep-set narrowed to
  `SELECT id FROM items`.
- **ERR-101**: far pager pages become inert plain `View`s; only the ±2-page
  active window stays animated (on top of `189b457`'s immediate modal
  dismissal).
- **ERR-106**: `scripts/serve-update.mjs` runs as the linger-enabled systemd
  user service `pvvault-update.service` (`Restart=on-failure`).

## 3. Phases

1. Enhanced-version durability + toggle + share + backup inclusion
   (`ViewerModal`, `useUpscale.ts`, `backup.ts`).
2. Delete/orphan-sweep fixes (`vault.ts`, `upscale-queue.ts`).
3. Pager windowing (ERR-101) in `ViewerModal`.
4. Update server: systemd unit + publish 1.2.3-14 through it
   (`scripts/pvvault-update.service`, deployment docs).
5. Version bookkeeping: `1.2.2` → `1.2.3` (versionCode 14), CHANGELOG,
   release build, publish, verify channel.

## 4. Tests / acceptance criteria

- All 1.2.x gates green before build (`tsc`, `expo lint`, `vitest`).
- Enhanced version survives restart + cache clear; toggle/share work; backup
  round-trips `enhanced/`; deleting an item removes its enhanced file; orphan
  sweep removes outputs of deleted items only.
- No popup-close OOM on the real vault (GC-log evidence).
- `update.json` + APK both served over tailnet HTTPS after publishing via the
  systemd service.
