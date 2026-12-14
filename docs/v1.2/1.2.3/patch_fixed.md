# Patch fixed — Preserved enhanced versions + OOM/pipeline fixes (1.2.3)

**Patch:** 1.2.3
**Released:** 2026-12-14
**Version name:** `1.2.3` · **versionCode:** `14` · **runtimeVersion:** `1.2.3`
**Commits:** `189b457` (1.2.2 modal-dismiss, folded in) · `bd5e3a7` (this patch)
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.2.3-14.apk`
**SHA-256:** `754082396dc2f4f36f9c3f2faa45f9ddce9c4baa01a53642eb27333b757271f5`
**Size:** 238,586,234 bytes
**Signing cert SHA-256:** `621c2438…` (same release key)

> Backfill note: this record was written on 2026-12-14 from git history and
> `docs/v1.2/logs/build-log.md` / `error-log.md`, which **were** kept during
> this patch; the three-file folder form postdates the patch (docs rule).

---

## 1. What was fixed

- **Enhanced versions are durable**: finished 2× outputs live in the vault dir
  (`pvvault/enhanced/<id>.x2.jpg`), survive restarts/cache clears, hydrate in
  the viewer from disk.
- **Original ⇄ Enhanced toggle** replaces the one-way revert chip; **Share**
  acts on the displayed version.
- **Backups include `enhanced/`** (size counted in the 600 MB guard; restore
  writes them back).
- **ERR-104**: `deleteItemFiles` removes the enhanced version.
- **ERR-105**: orphan-sweep guard un-inverted; keep-set = existing items only.
- **ERR-101**: far pager pages inert; ±2-page active window animated (with
  `189b457`'s immediate modal dismissal) — per-cycle mount work cut ~99.9%.
- **ERR-106**: update server runs as the linger-enabled systemd user service
  `pvvault-update.service`; 1.2.3-14 re-published through it.

## 2. Verification (gates)

From `docs/v1.2/logs/build-log.md` (2026-12-14):

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errors |
| `npx expo lint` | ✅ clean |
| `npx vitest run` | ✅ 189/189 (14 files) |
| `./gradlew assembleRelease` | ✅ BUILD SUCCESSFUL in 4m 41s (128 executed / 1172 up-to-date) |

Memory-limited build flags used: `-Pkotlin.daemon.jvmargs=-Xmx1536m
-Dorg.gradle.workers.max=4`; `./gradlew --stop` after — daemon never crashed.

## 3. Release build + install

- APK `app-release.apk`, 238,586,234 bytes, cert `621c2438…` (release key).
- `adb install -r` over **1.2.1-12** (1.2.2 never built) — no uninstall, vault
  data preserved; app launched, zero new crash-buffer entries.

## 4. Publish verification

- APK copied to `~/pvvault-updates/releases/PVVault-1.2.3-14.apk`; the systemd
  watcher regenerated `update.json`; manifest sha256 `754082396dc2…` verified
  against the served file; manifest + APK both HTTP 200 over tailnet HTTPS.

## 5. Follow-ups (not in this patch)

- ERR-103 device-storage cleanup (user action).
- Viewer full-resolution decode OOM (ERR-107) — separate allocation source,
  fixed in [1.2.4](../1.2.4/patch_fixed.md).
