# Patch plan — Rules pointer cleanup after rules/ move (1.3.8)

**Patch:** 1.3.8 (docs/rules cleanup + app-lock indicator bug fix; released
as 1.3.8 / versionCode 28 to close this patch)

## Changes

- **AGENTS.md prebuild policy**: replace the bare "run
  `npm run build:release`" wording with a deferral to the scoped command in
  `rules/build-rules.md` (plain invocation only on an idle host), removing
  the contradiction with `rules/deployment.md` rule 3.
- **AGENTS.md publish section**: replace the duplicated step-by-step publish
  flow with a short pointer to `rules/deployment.md` as the single normative
  source (atomic `.tmp` → `.apk` publish, no manual server, live Tailscale
  verification summarised in one line).
- **Live pointers**: repoint `README.md` (Deployment & updates → Deployment
  rule + Build rules), `scripts/build-release-apk.sh` (ABI comment →
  `rules/build-rules.md`), and `scripts/serve-update.mjs` (CHANGELOG notes
  comment → `rules/deployment.md`) at `rules/`. Historical patch records
  under `docs/v1.2/` are not rewritten.
- **Split AGENTS.md into `rules/` with conditional reading**: move the Expo
  template sections to `rules/expo.md`, the patch workflow to
  `rules/docs-workflow.md`, the version/pre-release checklist and Native
  Prebuild Policy into `rules/deployment.md`, and signing/architecture notes
  into `rules/build-rules.md`. AGENTS.md becomes a slim index whose routing
  table tells agents to read a rule file only when its trigger matches the
  task — explicitly: ordinary bug fixes/features do **not** read
  `rules/build-rules.md` or `rules/deployment.md`. Update back-references
  (`rules/deployment.md` rule 2, `docs/README.md`) to the new homes.
- **App-lock indicator fix** (`src/app/(tabs)/settings/privacy.tsx`): make
  the Vault-security app-lock `SecurityRow` conditional on `appLock`
  (icon/tone/text), mirroring the capture indicator above it; also switch
  the toggle row's leading icon (`lock-closed` ↔ `lock-open`). No store or
  persistence change — `setAppLock` already updates and queues correctly.
- **Release to close**: bump 1.3.8 / versionCode 28 / runtimeVersion 1.3.8
  (`app.json`, `package.json`, `CHANGELOG.md`), non-clean prebuild, scoped
  build per `rules/build-rules.md`, signature verify, atomic publish +
  live verification per `rules/deployment.md`, then `patch_fixed.md`.

## Verification

- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- `node --check scripts/serve-update.mjs`; `bash -n scripts/build-release-apk.sh`.
- Grep: no live (non-historical) references to
  `docs/v1.0/deployment-and-updates.md` remain outside that file itself and
  the historical 1.2.x patch records.
- Release 1.3.8 (code 28): non-clean prebuild, build under `MemoryMax=4G`
  scope, `apksigner verify`, atomic publish, live `update.json`
  versionCode/sha256/sizeBytes match + APK HEAD 200; `patch_fixed.md`
  written with that evidence to close the patch.
