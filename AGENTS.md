This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Docs & patch-version workflow (mandatory)

Every change is a **patch** unless the admin explicitly instructs otherwise.
Never create a major/feature docs folder (`docs/v2.0/`, `docs/v1.3/`, …) on your
own — that requires an explicit admin instruction.

Before starting work:

1. Read `expo.version` from `app.json` to know the current minor line
   (`docs/v<major>.<minor>/`).
2. List its patch folders (`docs/v<major>.<minor>/<X.Y.Z>/`) in semver order and
   take the highest.
3. If it contains `patch_fixed.md`, that patch is **closed** — start the next
   increment: create `docs/v<major>.<minor>/<next-patch>/` (highest patch + 1)
   and do the work there. If `patch_fixed.md` is absent, that patch is **open** —
   continue in its folder; do not create a new one.
4. Use the three standard file names in every patch folder — never ad-hoc names:
   - `patch_issue.md` — the issue: expected vs actual, reproduction, root causes
     and every defect found for this patch;
   - `patch_plan.md` — the plan: scope, design, phases, tests and acceptance
     criteria;
   - `patch_fixed.md` — the fix record: written/updated only when fixes are
     applied, verified and released.
   Update the issue and plan when scope changes.
5. Write `patch_fixed.md` only after the patch is implemented, verified
   (`npx tsc --noEmit`, `npx expo lint`, `npx vitest run`, plus device QA where
   relevant) and released. It must state the version and `versionCode`, what was
   fixed, the verification evidence and the release date. Its presence closes the
   folder; the next agent starts the following patch increment.

Full layout and examples: [`docs/README.md`](./docs/README.md).

## Release Build & Deployment (Self-Hosted Android APK)

PVVault ships signed release APKs locally via Gradle and distributes them over Tailscale HTTPS (`https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/update.json`), rather than EAS cloud builds or Google Play. Full blueprint and server details: `docs/v1.0/deployment-and-updates.md`.

### Pre-Release Checklist

1. **Follow the Version Name (`MAJOR.MINOR.PATCH`) & `versionCode` rules:**
   - **Major update (`X.0.0`)**: breaking changes, incompatible vault/backup schema changes, or major architectural overhaul (resets minor & patch to `0`).
   - **Feature added (`X.Y.0`)**: new backwards-compatible user-facing feature (e.g. `1.1.0` search, `1.2.0` upscaling; resets patch to `0`).
   - **Patch work (`X.Y.Z`)**: bug fixes, performance/stability fixes, or small improvements on the current feature line (e.g. `1.2.1` → `1.2.4`).
   - **`expo.android.versionCode`**: strictly increasing integer (`+1` on **every** release APK, e.g. `15` → `16`). **Never** reset `versionCode` on a major or minor bump—Android refuses to install upgrades unless `versionCode` increases.
   - **`expo.runtimeVersion`**: update to match `expo.version` whenever native modules/code/config change (or on each release).
   - Update **`app.json`** (`expo.version`, `expo.android.versionCode`, `expo.runtimeVersion`), **`package.json`** (`"version"` matching `expo.version`), and **`CHANGELOG.md`** (`## [<version>] - YYYY-MM-DD`, from which `scripts/serve-update.mjs` extracts release notes automatically).
   - Release APK filename convention: `PVVault-<versionName>-<versionCode>.apk`.
2. **Run quality gates (must all pass before building):**
   ```bash
   npx tsc --noEmit
   npx expo lint
   npx vitest run
   ```

### Native Prebuild Policy (Only Use `--clean` When Necessary)

`npx expo prebuild --platform android --clean` deletes `android/` (`.cxx/`, `.gradle/`, `build/`), forcing a slow full C++ NDK/Codegen/R8 rebuild across all 4 ABIs. **Do NOT run `--clean` by default.**

- **Only `src/` / `assets/` / `modules/*/android/` edits (no `app.json` change):** skip `prebuild` completely and run `npm run build:release`.
- **Standard release version bump (`app.json` `version` / `versionCode` / `runtimeVersion`):** run `npx expo prebuild --platform android` (**without `--clean`**) to sync `build.gradle` and `strings.xml` while keeping C++/Gradle caches intact, then run `npm run build:release`.
- **Run `npx expo prebuild --platform android --clean` ONLY when:**
  1. Adding, removing, or upgrading native npm packages or `modules/*`
  2. Modifying or removing `plugins/*.js`, Android permissions, or `extra.cleartextHttpHosts`
  3. Upgrading Expo SDK / React Native
  4. Recovering from stale or broken native/CMake/Gradle build state

### Build & Sign Locally

Signing credentials live outside the repo in `~/.gradle/gradle.properties` (`PVVAULT_STORE_FILE`, `PVVAULT_STORE_PASSWORD`, `PVVAULT_KEY_ALIAS`, `PVVAULT_KEY_PASSWORD`) pointing to `~/.config/pvvault/keys/pvvault-release.p12`. `plugins/with-release-signing.js` fails release tasks if the keystore is missing so builds never fall back to `debug.keystore`.

```bash
# Default physical-device release build (arm64-v8a only; keeps x86_64 emulator dev intact).
# ALWAYS run it under the 4 GiB systemd scope — this host runs other workloads
# and uncapped builds have OOM-killed the daemon and frozen the system.
# (Rationale + heap tuning: docs/v1.3/1.3.5 notes and
# docs/v1.0/deployment-and-updates.md "Build memory limit".)
bash android/gradlew -p android --stop   # clear stale daemons first
systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=1G bash -c \
  'export NODE_OPTIONS=--max-old-space-size=1024; \
   ANDROID_HOME=$HOME/Android/Sdk ANDROID_SDK_ROOT=$HOME/Android/Sdk \
   npm run build:release -- arm64-v8a \
     -Pkotlin.daemon.jvmargs=-Xmx512m \
     -Dorg.gradle.workers.max=1 -Dorg.gradle.parallel=false \
     -Dorg.gradle.jvmargs=-Xmx2048m'
# Plain `npm run build:release` only on an idle host with nothing else running.
```

- Do **not** narrow `reactNativeArchitectures` in `android/gradle.properties`; `npm run build:release` passes `-PreactNativeArchitectures=arm64-v8a` on the CLI while keeping `x86_64` working for `npx expo run:android`.
- Verify the APK signature and output before publishing:
  ```bash
  "$ANDROID_HOME"/build-tools/*/apksigner verify --verbose --print-certs \
    android/app/build/outputs/apk/release/app-release.apk
  ```

### Publish to the Self-Hosted Update Server

`scripts/serve-update.mjs` runs as the linger-enabled systemd user service `pvvault-update.service` (`127.0.0.1:8787`), exposed via `tailscale serve --set-path /pvvault`. It watches `~/pvvault-updates/releases/`, rehashes on change, extracts notes from `CHANGELOG.md`, and atomically rewrites `~/pvvault-updates/update.json`.

1. **Copy via a non-`.apk` temp file and rename atomically** (prevents the watcher from hashing a partial file):
   ```bash
   VERSION=$(node -p "require('./app.json').expo.version")
   CODE=$(node -p "require('./app.json').expo.android.versionCode")
   DEST="$HOME/pvvault-updates/releases"
   cp android/app/build/outputs/apk/release/app-release.apk "$DEST/PVVault-${VERSION}-${CODE}.apk.tmp"
   mv "$DEST/PVVault-${VERSION}-${CODE}.apk.tmp" "$DEST/PVVault-${VERSION}-${CODE}.apk"
   ```
2. **Do not start a manual server process** if `pvvault-update.service` is running; if needed, trigger a refresh with `systemctl --user reload-or-restart pvvault-update.service` (or `kill -HUP` on its PID).
3. **Verify the live Tailscale endpoint & device install:**
   ```bash
   curl -fsSL https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/update.json
   curl -fsSI https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/releases/PVVault-${VERSION}-${CODE}.apk
   # Optional direct USB check (preserves SQLCipher DB & vault data):
   adb install -r android/app/build/outputs/apk/release/app-release.apk
   ```
