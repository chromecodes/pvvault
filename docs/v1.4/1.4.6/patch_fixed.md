# 1.4.6 — Public HTTPS update channel (GitHub Releases): fixed

## Release

- Version: **1.4.6**
- `versionCode`: **35**
- Release date: **2026-12-25**
- Release URL: `https://github.com/chromecodes/pvvault/releases/tag/v1.4.6`
- Manifest URL: `https://github.com/chromecodes/pvvault/releases/latest/download/update.json`
- APK: `PVVault-1.4.6-35.apk`

## Implemented

- Replaced `expo.extra.updateManifestUrl` in `app.json` (previously the
  private Tailscale hostname) with the public GitHub Releases HTTPS URL.
- Removed `expo.extra.cleartextHttpHosts` (`100.109.68.0`) so
  `plugins/with-vault-security.js` generates `network_security_config.xml`
  with `<base-config cleartextTrafficPermitted="false">` and no cleartext
  domain exceptions.
- Bumped `app.json` (`1.4.6`, `runtimeVersion` `1.4.6`, `versionCode` `35`),
  `package.json` (`1.4.6`), and `CHANGELOG.md`.
- Confirmed automatic update checks remain wired in `src/app/_layout.tsx`
  (2.5s after launch and on `AppState` `'active'` resume), presenting
  `<UpdatePromptSheet />` when a higher `versionCode` is available.

## Verification

- `npx tsc --noEmit` — passed.
- `npx expo lint` — passed.
- `npx vitest run` — **31 files, 350 tests passed**.
- `npx expo prebuild --platform android --clean` — passed; confirmed
  `android/app/src/main/res/xml/network_security_config.xml` has
  `cleartextTrafficPermitted="false"` with no domain exceptions,
  `versionCode 35`, `versionName "1.4.6"`.
- Release build (`arm64-v8a`, 4 GiB systemd scope) — **BUILD SUCCESSFUL
  in 2m 45s** (after two canceled attempts whose compiled/R8 outputs were
  reused).
- `apksigner verify --verbose --print-certs` — **Verifies**, APK Signature
  Scheme **v2**, signer `CN=PVVault`, certificate SHA-256
  `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`.
- `aapt dump badging` — `com.pvvault.app`, `versionCode='35'`,
  `versionName='1.4.6'`.
- File SHA-256:
  `0ca0a009c0fb2a460e7e0b1937bd4040e5261f3f0dec9824498d81c94d73369e`,
  size **135725922** bytes.
- Live manifest (`curl -fsSL https://github.com/chromecodes/pvvault/releases/latest/download/update.json`)
  — matches `versionCode 35`, `sha256`, and `sizeBytes`.
- Live APK HEAD (`curl -fsSLI`) — `302` → `HTTP/2 200`,
  `content-length: 135725922`.

## Notes

- On-device E2E confirmation of GitHub Releases 302 redirect handling
  inside `File.downloadFileAsync` should be tested on the Nord when
  installing the next update (`1.4.7+`).
- Users on `1.4.5` or earlier still have the old Tailscale URL baked in
  and must install `PVVault-1.4.6-35.apk` once manually; subsequent
  releases will check and prompt automatically on launch.
