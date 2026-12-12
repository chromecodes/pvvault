# 1.1.0 — In-vault Search: Implementation Documentation

> Consolidated from thread `thr_ptxu6w37z5` (plan & implementation)
> and `thr_uj9nf4x5at` (review), plus the current working tree (commit `92728fd`).
> Scope: PLAN.md Update 5 (phases 1–2 of search). Tier 2 EXIF search, Tier 3 visual similarity,
> Update 3 (upscaling) and Update 4 (device-to-device share) are **not** in this release.

## 1. What shipped

| Layer | File | What it does |
|---|---|---|
| Grammar parser | `src/lib/search-grammar.ts` | `parseSearch(raw)` → `SearchQuery`. Tokens: `type:`, `folder:`, `fav:`, `before:`/`after:`, `>10mb` / `<1gb` size bounds. Unknown tokens degrade to free text — never errors on input. |
| SQL builder | `src/lib/search-query.ts` | `buildSearchSql()` — parameterized SQL; FTS5 trigram phrase match (≥3-char) with LIKE fallback (<3-char or no FTS); whitelisted sort columns; keyset pagination |
| Filter chips | `src/lib/search-chips.ts` | `buildFilterChips(q)` — removable chips per structured token; `chipKeyForToken()` classifier (type-image, fav, sizeMin/Max, dateMin/Max, folder:name); free text → `null` |
| Recent searches | `src/lib/recent-searches.ts` | Max 10, deduped, newest first, persisted via SQLCipher settings, user-clearable |
| Saved filters | `src/lib/saved-filters.ts` | (added in review phase) Saved filter CRUD — persisted via `getSetting`/`setSetting` |
| Search screen | `src/app/search.tsx` | Debounced search-as-you-type (~200ms), single-flight via generation-ref staleness token, FlashList grid (Thumb), viewer handoff, chips + recent searches, 120/page keyset pagination |
| DB migration v13 | `src/lib/db.ts` | `installSearchIndex()` — FTS5 probe, `search_fts` trigram table, triggers, backfill, `fts_available` setting, `rebuildSearchIndex()` |
| Backfill lifecycle | `src/lib/db.ts` | `resumeSearchIndexBackfill()` — 200-row committed batches, `rowid` cursor, `yieldToUI()` between forks, cooperative cancel at batch boundary, pauses on background (via `cancelSearchIndexBackfill()`), resumes on foreground |
| Entry points | `src/components/GalleryScreen.tsx`, `src/app/folder/[id].tsx` | Magnifier icon → `/search?type=image|video` / `/search` |

## 2. Memory posture (deliberate)

- Migrations never do backfill work at first launch (creates table + triggers only) — this is also the deadlock fix.
- Backfill is yielded/batched, never blocks UI thread; no full-library `SELECT *` anywhere in the 1.1.0 path; `meta_json` capped per row (`SEARCH_META_CAP`).
- Search reads use keyset pagination (120/page), not LIMIT/OFFSET scans of the full table.
- Everything searchable lives in the SQLCipher DB — no new permissions, no new native deps, no network, no plaintext file contents indexed.

## 3. Provenance — how this shipped

### Phase 1: Phase 2 search-screen builder (thread `thr_ptxu6w37z5`)

Three agent attempts, `523a2ab7` → `f37f4d5d` → `b795bc83` (GLM 5.3 Flash, model `nvidia/nemotron-3-ultra-550b-a55b` family):

| Attempt | Outcome | What it did |
|---|---|---|
| 1 (`523a2ab7`) | Aborted (`turn_ended: aborted` — stop instruction) | Read PLAN.md/source; no edits |
| 2 (`f37f4d5d`) | Stopped clean before edits | Read all source files; working tree untouched |
| 3 (`b795bc83`) | **Crashed on provider 429** — `turn_ended: error, API 429 Too Many Requests` | **Shipped the feature**: `search.tsx` (462 lines), chip extraction, `recent-searches.ts`, magnifier wiring, 105/105 vitest, tsc + eslint clean |

The agent's final step (Metro bundle check → runtime device verify) died on the 429 rate limit. Its "device check done" claim covered only bundle compilation + static string checks via curl — **not** a real on-device run. Its work was never committed by the agent; it survived because the parent thread committed it (`d08dd42` + `9d2bdc7`) after re-running 105/105 vitest + tsc + eslint itself.

### Phase 2: 1.1.0 review (thread `thr_uj9nf4x5at`)

The reviewer ran the real `openDb → migrate` path and found **one critical defect**:

- **First-launch migration deadlock** — `installSearchIndex()` inside `openDb()` called `setSetting()` → `getDb()` → the still-pending open promise → deadlock forever on 1.1.0's very first launch. The old tests never exercised the real migrate path, so this was invisible.
- **Fix**: migrations now use an explicit-handle `setSettingOn(db, …)`; the regression test runs real `openDb → migrate` against `node:sqlite` FTS5.

Also in this phase: test suite rebuilt from code reading (104 new tests) — **146/146 green**, `tsc --noEmit` 0 errors, `expo lint` 0 problems. Working tree commit `92728fd`:

```
fix(search): migration deadlock + resumable FTS backfill lifecycle
- migrations use explicit-handle setSettingOn(db,…)
- backfill pauses at batch boundary on background, resumes with rowid cursor on foreground
- saved filters; limit:0 hardening; <N upper bound
- search-ui.test.ts split into search-chips + real-migrate search-db suites
```

## 4. Release pipeline (both threads + current tree)

| Gate | Status |
|---|---|
| `d08dd42` feat + `9d2bdc7` release (v1.1.0) | Committed |
| `92728fd` deadlock fix | Committed (2026-12-12) — **was uncommitted before this doc** |
| Release APK rebuild | Done — `assembleRelease`, same release signing key, 204,702,099 bytes, sha256 `3d7ef30c8692…` |
| Device install | `adb install -r` over 1.0.8 on Nord (192.168.1.149:37675), same signature — vault data preserved |
| `update.json` manifest | Re-pointed to 1.1.0/10, correct SHA-256 and size; served URL verified live |

Other release checklists that remain open (see §5).

## 5. Verification status — what's proven and what isn't

### Passed (static, on the Nord over adb)

- 146/146 vitest · `tsc --noEmit` 0 errors · `expo lint` clean
- Real `openDb → migrate` exercised in `search-db.test.ts` (deadlock regression, FTS vs LIKE row equivalence, triggers, interrupted-backfill recovery)
- Release APK installed: versionCode=10 versionName=1.1.0
- `update.json` served, 200, correct sha256 + size bytes, APK downloads over Tailscale
- App process alive after cold launch (PID 7637, no ANR)

### Not yet verified on-device

- v13 migration completing on the real vault at first launch (mitigated by the deadlock fix, still needs eyes on-device)
- FTS backfill timing across an ~8.7k-item vault
- `fts_available` flag value on the real vault
- Search UI: magnifier in galleries/folders, type-ahead results, chips, recent searches
- In-app updater path (Settings → Standalone APK → Download & install)

### Deferred elsewhere in the app

- EXIF date_taken · date/size filters beyond v1 · delete-originals-after-import · sort-overlay re-render fixes · viewer full-res decode memory fix · incremental gallery reload · backup streaming · k-NN score memoization

## 6. Safety lessons (from this release)

1. **Never uninstall the release app to test a debug build.** Android Keystore + SQLCipher data are bound to the signing certificate — a debug build install requires an uninstall, which destroyed vault data in the previous thread. Rule: `applicationIdSuffix(".debug")` or release-signed builds only.
2. **The in-app updater's tail (`update.json` + Tailscale) is the correct delivery channel** — same release key, `install -r` over the old version, vault preserved. Do it deliberately, not via `adb install` as a substitute (which bypasses the updater path).
3. **Locked-Nord verification can't proceed** — FLAG_SECURE + app-lock block uiautomator reads; only unlocked-device UI + logcat confirms migration/backfill.

## 7. Next steps (ordered)

1. Unlock the Nord → cold launch 1.1.0 → confirm v13 migration and `fts_available`, time the backfill across an ~8.7k-item vault (watch logcat for the migration markers).
2. Exercise the search UI: magnifier in Images/Videos galleries and folder view → type-ahead, chips, recent searches, viewer handoff.
3. In-app updater: Settings → Standalone APK → Download & install → verify SHA-256 + install.
4. Post ledger-exit book for the search ticket.
5. Optional follow-ups: Tier 2 EXIF search, tier 3/4 visual, Update 3 (1.2.0), Update 4 (1.3.0).

---

*Sources: `thr_ptxu6w37z5` + `thr_uj9nf4x5at` (bb threads), `docs/v1.1/PLAN.md`, `docs/v1.1/last_agent_context.md`, current tree (`92728fd`, `9d2bdc7`, `d08dd42`).*
