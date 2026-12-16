# Patch issue — Stale build/deployment pointers after rules/ move (1.3.8)

**Patch:** 1.3.8 (patch on the 1.3.0 feature line) — docs/rules cleanup opening this folder
**Baseline:** 1.3.7, versionCode 27
**Plan:** [patch_plan.md](./patch_plan.md)

## Context

The 2026-12-16 rules update (`b9f8f6d` → `ce94a86`) moved the normative
build/deployment rules to `rules/build-rules.md` and `rules/deployment.md`
(decoupled from `docs/`), and trimmed AGENTS.md to point at them. Review of
that change flagged three remaining inconsistencies:

1. **Ambiguous build invocation in AGENTS.md** — the Native Prebuild Policy
   (lines 98–99) still says "run `npm run build:release`", while
   `rules/deployment.md` rule 3 says build *only* via the 4 GiB scoped
   command in `rules/build-rules.md` (plain invocation only on an idle host).
2. **Duplicated publish flow in AGENTS.md** — "Publish to the Self-Hosted
   Update Server" (lines 122–141) restates the whole atomic-publish +
   live-verify flow that `rules/deployment.md` now owns normatively; two
   copies can drift.
3. **Stale primary pointers outside AGENTS/rules** — `README.md`,
   `scripts/build-release-apk.sh`, and `scripts/serve-update.mjs` still cite
   `docs/v1.0/deployment-and-updates.md` as the blueprint, predating the
   `rules/` move. (Historical 1.2.x patch records citing it are left as-is.)
4. **AGENTS.md still too long / unconditional** — after the `rules/` split it
   remained 130 lines, ~45% release/build duplication of `rules/` and ~31%
   generic Expo template, loaded in full for every task. Fixing an ordinary
   bug should not require reading release/build rules at all.
5. **App-lock security indicator does not update on toggle** (user report,
   on device): in Settings → Privacy & backup, toggling "Require unlock on
   launch & return" does not change the Vault-security indicator row — it
   always shows the green checkmark with "App lock with PIN / biometrics",
   even with app lock OFF. Root cause: that `SecurityRow` is static
   (default `tone='ok'`, fixed text), unlike the neighbouring capture
   indicator which is conditional on `preventScreenCapture`. The Switch
   itself is correct (`value={appLock}` from the store).

## Expected vs actual

- Expected: one normative source per topic (`rules/build-rules.md` for
  builds, `rules/deployment.md` for publishing); AGENTS.md defers to them
  with no contradictory or duplicated instructions; live files point at
  `rules/`; the app-lock indicator reflects the toggle.
- Actual: as above — one contradictory phrasing, one duplicated section,
  three stale pointers, an oversized unconditional AGENTS.md, and a static
  app-lock indicator.
