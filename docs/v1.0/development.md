# Development

## Requirements

- Node LTS, **pnpm** (project uses `pnpm-lock.yaml`)
- JDK 17 + Android SDK (`ANDROID_HOME`); `adb`
- A physical device or emulator (API 31+). Expo Go will **not** work — the app
  needs SQLCipher, the TFLite runtime, and the local encoder.

## Setup

```bash
pnpm install
npx expo run:android      # build + install the dev client (required: native modules)
npx expo start            # dev server (dev client already installed)
```

`npx expo run:android` compiles the native project (CNG — `android/` is generated;
never edit it by hand) and launches Metro.

## Commands

| Command | Purpose |
|---|---|
| `npx expo start` | Metro dev server |
| `npx expo run:android` | Rebuild + install the dev client |
| `npx tsc --noEmit` | Typecheck |
| `npx expo lint` | ESLint |
| `npx vitest run` | Unit tests |
| `npx expo-doctor` | SDK/dependency/config health |
| `npx expo install <pkg>` | Add a dependency at the SDK-correct version |
| `npx expo install --fix` | Align dependencies with the SDK |

## Tests

Pure logic is unit-tested with **vitest** (`src/lib/__tests__/*.test.ts`):
`story-order`, `exif`, `metadata`, `format`.

```bash
pnpm test          # or: npx vitest run / npx vitest watch
```

When adding pure logic (ordering, parsing, formatting), prefer putting it in a
module with no React Native imports so it stays testable, and add a test.

## Adding a native module

1. `npx expo install <package>`
2. Rebuild: `npx expo run:android` (or an EAS dev build).
3. Guard optional modules behind a dynamic `import()` + `try/catch` so the app
   degrades gracefully if the module isn't linked yet (see `VideoPlayer`,
   `AppLock`, `ExportSheet`).

## Adding a DB column / migration

1. Bump `DB_VERSION` in `src/lib/db.ts` and add an `if (current < N) { … }` step.
2. Add the column to `ITEM_COLUMNS`, `insertItem`, `restoreBackupData`, and the
   `VaultItem` type.
3. Update the SELECT projections (`stories.ts` `ITEM_COLS`).

## Adding a screen

Create a file under `src/app/…` (expo-router auto-registers it). Use
`ScreenHeader`, `goBack` from `@/lib/nav` for back, and `Skeleton` for loading.
If it's a route with a back affordance, prefer `goBack(fallback)` over a raw
`router.back()`.

## Conventions

- **Single source of truth**: mutations update the DB and the Zustand store, then
  call `bump()`; components derive from the store.
- Keep components lean; put logic in `src/lib`/`src/hooks`.
- ESLint config is strict (React Compiler rules). Imperative APIs (video player,
  reanimated shared values, gesture refs) legitimately need
  `react-hooks/immutability` / `react-hooks/refs` disables — scope them narrowly.
- Match the theme tokens in `src/lib/theme.ts` (colors, spacing, radius, shadow).

## Shipping updates (OTA)

This project includes `expo-updates` and a **Settings → App updates** card that
checks the configured channel, downloads the bundle, and restarts into it.

1. Configure the service once (requires an Expo account):
   ```bash
   npx eas-cli login
   npx eas-cli update:configure   # writes updates.url + projectId + runtime config
   npx expo run:android           # rebuild after adding the native module/config
   ```
2. Publish JS/asset changes:
   ```bash
   npx eas-cli update --channel production --message "Describe the change" --environment production
   ```
3. On the device, use **Settings → App updates → Check for updates**, then
   **Download & restart** when one is available.

`app.json` uses `runtimeVersion: "1.0.0"` and the `production` channel;
`eas.json` defines development/preview/production channels. Keep runtime version
in sync with native code: OTA updates cover JavaScript and assets, **not** new
native modules or other native changes. If `Updates.isEnabled` is false, the
card explains that configuration is missing rather than crashing.

For full APK/native upgrades, use the Play Store or the self-hosted standalone
APK flow below.

## Standalone APK updates

The app also supports **Settings → Standalone APK** for signed, self-hosted
updates. This is separate from OTA and is the path for native changes.

1. Host an `update.json` over HTTPS using
   [`update-manifest.example.json`](./update-manifest.example.json):
   ```json
   {
     "versionCode": 2,
     "versionName": "1.0.1",
     "apkUrl": "https://updates.example.com/PVVault-1.0.1.apk",
     "notes": "Hotfix notes",
     "minSupportedVersionCode": 1,
     "mandatory": false
   }
   ```
2. Set `expo.extra.updateManifestUrl` in `app.json` to that HTTPS URL.
3. Set `expo.android.versionCode` to the installed build's code. For each new APK,
   increment `versionCode` (and usually `version`), rebuild, sign with the same
   key, and upload the APK alongside the updated manifest.
4. On the device, **Check APK update**, then **Download & install**. Android
   shows its package installer; the user confirms installation. If needed,
   allow "Install unknown apps" for PVVault in system settings.

`eas.json` builds APKs for preview and production (`android.buildType: "apk"`).
The manifest is fetched with `fetch`, the APK is downloaded with
`File.downloadFileAsync` (streaming progress), and installation is launched via
`expo-intent-launcher` with `application/vnd.android.package-archive`.
`REQUEST_INSTALL_PACKAGES` is declared in `app.json`. Only HTTPS manifests/APKs
are accepted; keep the same signing key or Android will reject the update.

Use **OTA for hotfixes** (JS/assets) and this standalone APK flow for native
changes or full standalone releases.

## Release

1. **Branding**: replace `assets/images/{icon,android-icon-foreground,android-icon-background,android-icon-monochrome,splash-icon,favicon}.png`
   (see `app.json`) and set `expo.version`.
2. **Build** (EAS):
   ```bash
   npx eas-cli build -p android --profile production
   npx eas-cli submit -p android
   ```
   (add an `eas.json` with `development` / `preview` / `production` profiles first).
3. **Pre-flight**: `tsc` + `lint` + `vitest` + `expo-doctor` all green, then a
   device smoke test (lock → import → browse → viewer → videos → stories → export
   → settings/backup).

## Known constraints

- Backup is built in memory (≤ 600 MB); streaming is a future improvement.
- Zip import streams to disk with bounded memory (no size limit); peak RAM ≈ one
  1 MiB chunk regardless of archive size.
- Story clustering is O(n²) over embedded images, capped at 1000 (`MAX_CLUSTER_INPUT`).
- `expo-image-picker` import can't delete the originals from the gallery yet.
