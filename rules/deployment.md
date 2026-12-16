# Deployment rule — Tailscale update server

How release builds ship via the Tailscale server. Build constraints:
[`build-rules.md`](./build-rules.md). Follow exactly.

Read this file **only** when the task actually versions, prebuilds,
builds, signs, or publishes a release. Ordinary bug fixes and features do
not need it (see the routing table in `AGENTS.md`).

## Server facts (fixed)

- Publisher: `scripts/serve-update.mjs` as the linger-enabled user service
  `pvvault-update.service` on `127.0.0.1:8787`, exposed by
  `tailscale serve --set-path /pvvault`.
- Serve URL: `https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/update.json`
  (also set as `expo.extra.updateManifestUrl` in `app.json`).
- Releases dir: `~/pvvault-updates/releases/`; the watcher rehashes on change
  and atomically rewrites `~/pvvault-updates/update.json`.
- Selection: **highest versionCode wins** (newest mtime breaks ties). Notes
  are extracted from `CHANGELOG.md` by version name — no changelog section,
  no release notes.

## Version rules & pre-release checklist (moved from AGENTS.md)

Follow the Version Name (`MAJOR.MINOR.PATCH`) & `versionCode` rules:

- **Major update (`X.0.0`)**: breaking changes, incompatible vault/backup schema changes, or major architectural overhaul (resets minor & patch to `0`).
- **Feature added (`X.Y.0`)**: new backwards-compatible user-facing feature (e.g. `1.1.0` search, `1.2.0` upscaling; resets patch to `0`).
- **Patch work (`X.Y.Z`)**: bug fixes, performance/stability fixes, or small improvements on the current feature line (e.g. `1.2.1` → `1.2.4`).
- **`expo.android.versionCode`**: strictly increasing integer (`+1` on **every** release APK, e.g. `15` → `16`). **Never** reset `versionCode` on a major or minor bump—Android refuses to install upgrades unless `versionCode` increases.
- **`expo.runtimeVersion`**: update to match `expo.version` whenever native modules/code/config change (or on each release).
- Update **`app.json`** (`expo.version`, `expo.android.versionCode`, `expo.runtimeVersion`), **`package.json`** (`"version"` matching `expo.version`), and **`CHANGELOG.md`** (`## [<version>] - YYYY-MM-DD`, from which `scripts/serve-update.mjs` extracts release notes automatically).
- Release APK filename convention: `PVVault-<versionName>-<versionCode>.apk`.

Quality gates (must all pass before building): `npx tsc --noEmit`,
`npx expo lint`, `npx vitest run`. (See the Native Prebuild Policy below
for when to run prebuild at all.)

## Native prebuild policy (only use `--clean` when necessary)

`npx expo prebuild --platform android --clean` deletes `android/` (`.cxx/`, `.gradle/`, `build/`), forcing a slow full C++ NDK/Codegen/R8 rebuild across all 4 ABIs. **Do NOT run `--clean` by default.**

- **Only `src/` / `assets/` / `modules/*/android/` edits (no `app.json` change):** skip `prebuild` completely and build only via the scoped command in [`build-rules.md`](./build-rules.md) (`npm run build:release` inside the 4 GiB scope; plain invocation only on an idle host).
- **Standard release version bump (`app.json` `version` / `versionCode` / `runtimeVersion`):** run `npx expo prebuild --platform android` (**without `--clean`**) to sync `build.gradle` and `strings.xml` while keeping C++/Gradle caches intact, then build via [`build-rules.md`](./build-rules.md) as above.
- **Run `npx expo prebuild --platform android --clean` ONLY when:**
  1. Adding, removing, or upgrading native npm packages or `modules/*`
  2. Modifying or removing `plugins/*.js`, Android permissions, or `extra.cleartextHttpHosts`
  3. Upgrading Expo SDK / React Native
  4. Recovering from stale or broken native/CMake/Gradle build state

## Rules

1. **Versions first.** Bump `expo.version` + `package.json` version,
   `expo.android.versionCode` strictly +1 on every release APK (never reset
   on major/minor), `runtimeVersion` to match `expo.version` when native
   code/config changes. Add the `## [<version>] - YYYY-MM-DD` changelog
   section before publishing.
2. **Gates before build.** `npx tsc --noEmit`, `npx expo lint`,
   `npx vitest run` must pass. Sync native metadata without `--clean`
   unless the Native Prebuild Policy above says otherwise.
3. **Build only via [`build-rules.md`](./build-rules.md)** — the 4 GiB
   systemd-scoped command, single worker. Never two builds at once.
4. **Verify the signature** before publishing anything:
   `apksigner verify --verbose --print-certs` must pass (v2+).
5. **Publish atomically, never copy-as-.apk in place:**
   copy to `PVVault-<versionName>-<versionCode>.apk.tmp` inside `releases/`,
   then `mv` onto the final `.apk` name so the watcher never hashes a
   half-written file.
6. **Never start a manual server.** If `pvvault-update.service` is running,
   let it pick the file up itself; refresh with
   `systemctl --user reload-or-restart pvvault-update.service` only if it
   doesn't.
7. **Verify live before declaring done:** `curl` the Tailscale
   `update.json` and confirm `versionCode` + `sha256` + `sizeBytes` match
   the local APK exactly, and HEAD the APK URL returns 200. Device
   upgrade-install (`adb install -r`) preserves vault data — use it for QA.
8. **Cleanup:** old APKs may be deleted freely (the server only serves the
   highest versionCode); keep the previous release as rollback if in doubt.
   Deleted releases rebuild from git.

## One-command publish (after gates + build)

```bash
VERSION=$(node -p "require('./app.json').expo.version")
CODE=$(node -p "require('./app.json').expo.android.versionCode")
DEST="$HOME/pvvault-updates/releases"
cp android/app/build/outputs/apk/release/app-release.apk "$DEST/PVVault-${VERSION}-${CODE}.apk.tmp"
mv "$DEST/PVVault-${VERSION}-${CODE}.apk.tmp" "$DEST/PVVault-${VERSION}-${CODE}.apk"
curl -fsSL https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/update.json
```
