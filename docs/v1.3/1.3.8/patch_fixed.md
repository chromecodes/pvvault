# Patch fixed — Rules split + app-lock indicator fix (1.3.8)

**Patch:** 1.3.8
**Released:** 2026-12-16
**Version name:** `1.3.8` · **versionCode:** `28` · **runtimeVersion:** `1.3.8`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.8-28.apk`
**SHA-256:** `941881674e9bb990697ff679ee84f5ca5f279f5ac71390278bf3d2f3a26cc8c9`
**Size:** 135,635,178 bytes (`arm64-v8a`, local file 130M)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

- **App-lock indicator fix** (`src/app/(tabs)/settings/privacy.tsx`): the
  Vault-security fingerprint row is now conditional on `appLock` — green
  check + "App lock with PIN / biometrics" when on; warning indicator +
  "App lock off — no unlock check on launch or return" when off. The
  toggle row's leading icon also switches `lock-closed-outline` ↔
  `lock-open-outline`. Mirrors the existing dynamic capture indicator in
  the same file. No store/persistence change (`setAppLock` was already
  correct); the Switch itself always updated — the static indicator
  beside it did not.
- **Rules split / AGENTS.md slimming**: AGENTS.md 130 → 40 lines, now an
  index with conditional reading ("when fixing a bug there is no need
  for the release/build rules"). Sections moved to `rules/expo.md`,
  `rules/docs-workflow.md`, `rules/deployment.md` (version rules,
  prebuild policy), and `rules/build-rules.md` (signing). No content
  dropped; back-references in `docs/README.md`/`README.md` updated.
- **Stale-pointer cleanup**: `README.md`, `scripts/build-release-apk.sh`,
  `scripts/serve-update.mjs` repointed from
  `docs/v1.0/deployment-and-updates.md` to `rules/`; AGENTS.md
  prebuild/publish duplication removed (see patch_issue items 1–3).

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass (exit 0, no findings) |
| `npx vitest run` | **27 files / 318 tests passed** |
| `node --check scripts/serve-update.mjs` | ok |
| `bash -n scripts/build-release-apk.sh` | ok |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault`; cert SHA-256 matches 1.3.7 |
| Live endpoint | `update.json` versionCode 28 + sha256 + sizeBytes match local APK exactly; APK HEAD HTTP 200 |

Builds ran under the `MemoryMax=4G` scope per `rules/build-rules.md`
(single worker, Gradle 2 GiB / Kotlin 512 MiB / Metro 1 GiB). The scope
was OOM-killed twice during cold Metro bundling (journal: `oom-kill`,
4G peak) and succeeded on the third identical retry once Gradle/Metro
caches were warm — **BUILD SUCCESSFUL in 1m 55s**. No cap raise, no
command deviation.

## 3. Physical-device QA (OnePlus Nord, wireless adb)

- `adb install -r` of the 1.3.8 APK: **Success** (upgrade-install,
  vault data preserved).
- Launch reaches the AppLock gate (UIAutomator hierarchy shows only the
  SystemUI prompt surface), so the toggle itself could not be driven
  headlessly — FLAG_SECURE + app lock block hierarchy/screenshot reads,
  the same limitation recorded in earlier patch QA. Visual confirmation
  of the indicator flipping on toggle needs a physical fingerprint; the
  change is the identical conditional pattern as the capture indicator
  in the same screen, gated green by tsc/lint/vitest and a successful
  bundle of the shipped code.

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (app.json bump to
1.3.8/28), then the scoped `npm run build:release -- arm64-v8a` command
from `rules/build-rules.md`. Published atomically via `.tmp` copy +
rename into `~/pvvault-updates/releases/`; `pvvault-update.service`
regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 28
  versionName: 1.3.8
  sha256: 941881674e9bb990697ff679ee84f5ca5f279f5ac71390278bf3d2f3a26cc8c9
  sizeBytes: 135635178
  notes: extracted from CHANGELOG.md [1.3.8] section

HEAD /pvvault/releases/PVVault-1.3.8-28.apk
  HTTP/2 200
  content-length: 135635178
```

## 5. Follow-ups

- Physical-device visual check of the indicator (toggle app lock off/on
  in Settings → Privacy & backup) on next manual device session.
- Changes are in the working tree (not committed in this session);
  commit 1.3.8 when ready — the published APK and this record are the
  release evidence either way.
