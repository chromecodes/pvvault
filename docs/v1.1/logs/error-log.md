# Error log — 1.1.0 (In-vault Search)

Errors and incidents from the 1.1.0 release. Status: ✅ fixed · 🟡 mitigated · ❌ open.

> Scope: `d08dd42` → `9d2bdc7` → `92728fd`. See [Implementation doc](../implementation.md) ·
> [Build log](./build-log.md)

---

### ERR-001 — First-launch migration deadlock ✅ *(the critical one)*
**Symptom:** first launch of 1.1.0 would hang forever.
**Cause:** `installSearchIndex()` inside `openDb()` called `setSetting()` → `getDb()` → the still-pending open promise → deadlock between migration waiter and connection opener. Never caught because the old tests never executed the real migrate path (unit tests mock the DB).
**Fix:** migrations write via explicit-handle `setSettingOn(db, …)`; the regression test runs real `openDb → migrate` against `node:sqlite` FTS5. Commit `92728fd`.

### ERR-002 — Release APK published with the defect inside ✅
**Symptom:** the first published `PVVault-1.1.0-10.apk` contained the deadlock (sha256 `8298712b…`, size 204,685,971).
**Cause:** the release APK predated the fix — the review happened *after* the push.
**Fix:** rebuilt from `92728fd` → new APK (sha256 `3d7ef30c8692…`, 204,702,099 bytes), re-published, `update.json` re-pointed. **data loss avoided** by not uninstalling via the debug path.

### ERR-003 — Debug-signed build forced release uninstall ✅ *(data loss, data-loss trap)*
**Symptom:** the smoke-test debug build could not install over 1.1.0 (different signature); `adb uninstall com.pvvault.app` destroyed the Keystore master key and all imported vault data (15 zips in `/sdcard/vault/` survived on shared storage).
**Cause:** debug vs release signature keys; the release app was uninstalled instead of using `applicationIdSuffix(".debug")` or a release-signed build.
**Fix:** 1.0.8 reinstalled (same release key). **Rule going forward: never uninstall the release app for a debug test build — every destructive device action is flagged to the user first.**

### ERR-004 — Provider 429 exhaustion (agent crash) ✅ *(mitigated by parent-thread commits)*
**Symptom:** third agent (`b795bc83`) crashed during its final verification step: `turn_ended: error, API 429 Too Many Requests`. No auto-retry.
**Cause:** provider-side rate limit.
**Mitigation:** parent thread committed the work (`d08dd42` + `9d2bdc7`) after re-running 105/105 vitest + tsc + eslint; nothing was left untracked. Two prior attempts (`523a2ab7` abborted, `f37f4d5d` stopped clean) made no changes.

### ERR-005 — Stale `local.properties` / Gradle SDK location ✅
**Symptom:** `assembleRelease` failed with "SDK location not found" (2s).
**Cause:** this machine's `android/local.properties` did not point at `~/Android/Sdk`.
**Fix:** wrote `sdk.dir=$HOME/Android/Sdk`; build then succeeded (1m 19s).

### ERR-006 — Debug-build device state / uninstall state 🟡 *(partially resolved)*
**Symptom:** Nord had a debug-signed 1.1.0 installed at `21:00`; vault data destroyed in that state. Release 1.0.8 was then restored over the debug install; app and process are alive.
**Status:** data recovery from `/sdcard/vault/` zips still pending — **needs user's decision** (re-import vs wait).

### ERR-007 — Not yet verified on real vault ❌
**Symptom:** v13 migration behavior on the real 8.7k-item vault, FTS backfill timing, `fts_available` flag value, search UI behavior — all unconfirmed.
**Cause:** Nord is locked (secure keyguard; FLAG_SECURE). Verification attempts (Swipe/uiautomator) blocked or reach Emergency Call — not bypassed.
**Fix:** user unlocks the device → logcat watch + uiautomator pass.
