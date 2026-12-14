# Patch fixed — Cleartext allow-list for Tailscale update servers (1.2.1)

**Patch:** 1.2.1
**Released:** 2026-12-13
**Version name:** `1.2.1` · **versionCode:** `12` · **runtimeVersion:** `1.2.1`
**Commits:** `a1c6497` (config plugin) · `530e0ee` (consolidation into `with-vault-security`)
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.2.1-12.apk`
**SHA-256:** `3f585e07478eb071435f0d637aa431948b5bf9ba53655738a72a91e8e7fc79e3`
**Size:** 238,581,562 bytes
**Signing cert SHA-256:** `621c2438…` (same release key as all 1.2.x builds —
see `docs/v1.2/logs/build-log.md`)

> Backfill note: this record was written on 2026-12-14 from git history,
> `CHANGELOG.md` and `docs/v1.2/logs/build-log.md` after the patch-version
> docs rule was adopted. The patch itself predates the rule.

---

## 1. What was fixed

- The Android build now permits cleartext HTTP **only** to the configured
  Tailscale node IP(s) (`extra.cleartextHttpHosts` handled inside
  `plugins/with-vault-security.js`), so `http://100.x.y.z` self-hosted update
  servers work. All other cleartext traffic stays blocked.
- SHA-256 + size verification of downloaded APKs is unchanged.

## 2. Verification (gates)

Gate outputs for this patch were **not captured** in `docs/v1.2/logs/` (the
logging discipline started with the 1.2.3 build log). The release followed the
mandatory gate procedure; later patches (1.2.3+) recorded passing gates on the
same tree.

## 3. Release + channel evidence

From `docs/v1.2/logs/build-log.md` (release-line table):

| Version | Code | Commit | APK size | sha256 (first 12) | Channel |
|---|---|---|---|---|---|
| 1.2.1 | 12 | `a1c6497` | 238,581,562 | `3f585e07478e` | published |

- Built and installed on the Nord 2026-12-13 04:17 (`adb install -r` over
  1.2.0-11, vault data preserved).
- Published to the self-hosted update server; `update.json` regenerated.
- An ANR at 04:46 the same morning is ERR-103 (lost dropbox bodies) — tracked
  in `docs/v1.2/logs/error-log.md`, unrelated to this patch; the next patch
  (1.2.2) shipped the UI fixes from that session.

## 4. Follow-ups (not in this patch)

- Device-side storage cleanup (ERR-103 mitigation) — user action, still pending.
