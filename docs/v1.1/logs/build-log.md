# Build log — 1.1.0 (In-vault Search)

Chronological record of the 1.1.0 release: search implementation, review,
release pipeline, and the push to the in-app updater channel.

Legend: ✅ pass · ⚠️ warning · ❌ fail

> Scope: `d08dd42` → `9d2bdc7` → `92728fd`. See [Implementation doc](../implementation.md) ·
> [Error log](./error-log.md) · [v1.1 plan](../PLAN.md)

---

## 2026-12-12 — implementation (third agent `b795bc83`)

| Step | Result |
|---|---|
| Screen implemented (`src/app/search.tsx`, 462 lines) | ✅ |
| Entry points wired (Gallery + folder magnifier) | ✅ |
| Chip extraction → `search-chips.ts`, `recent-searches.ts` | ✅ |
| vitest | ✅ 105/105 (11 files) |
| `tsc --noEmit` / eslint | ✅ clean |
| Bundle check (Metro, route segments via curl) | ✅ 200, 6.2 MB |
| Device verification | ❌ **never ran** — Nord locked/PIN, FLAG_SECURE; agent died on provider 429 |

## 2026-12-12 — review (thread `thr_uj9nf4x5at`)

| Step | Result |
|---|---|
| Full suite re-run | ✅ **146/146** (4 files: grammar, query, chips, db) |
| `tsc --noEmit` | ✅ 0 errors |
| `expo lint` | ✅ 0 problems |
| Findings: first-launch deadlock (`setSetting` in `openDb()`) | ❌ **critical** — fixed in working tree |
| Fix: explicit-handle `setSettingOn(db, …)` | ✅ committed as `92728fd` |
| Regression: real `openDb → migrate` in `search-db.test.ts` | ✅ |
| Backfill lifecycle (pause/resume, `rowid` cursor, batch-boundary cancel) | ✅ committed as `92728fd` |
| `limit: 0` hardening, `<N` upper bound | ✅ |

## 2026-12-12 — release pipeline

| Step | Result |
|---|---|
| `git commit` (`92728fd`) | ✅ |
| `./gradlew assembleRelease` | ✅ **BUILD SUCCESSFUL** (1m 19s) — 204,702,099 bytes |
| `sha256` | `3d7ef30c8692…` |
| Install: `adb install -r` over 1.0.8 (same release signature) | ✅ `versionCode=10 versionName=1.1.0` |
| Cold launch (`force-stop` + `monkey`) | ✅ PID 7637, alive, no ANR |
| Manifest published (`~/pvvault-updates/update.json`) | ✅ 1.1.0/10, correct SHA-256 + size |
| `curl` Tailscale endpoint | ✅ 200 — serves 1.1.0 |
| Device UI verification | ❌ pending — Nord locked; v13 migration + FTS backfill unverified on real vault |
