# 1.4.6 — Switch updates to public HTTPS (GitHub Releases): plan

## Scope

1. Update `app.json`:
   - Bump `expo.version` `1.4.5` -> `1.4.6`, `expo.runtimeVersion` `1.4.5` -> `1.4.6`,
     `expo.android.versionCode` `34` -> `35`.
   - Set `expo.extra.updateManifestUrl` to
     `https://github.com/chromecodes/pvvault/releases/latest/download/update.json`.
   - Remove `expo.extra.cleartextHttpHosts` so `plugins/with-vault-security.js`
     disables cleartext HTTP everywhere (HTTPS-only).
2. Update `package.json` `"version"` to `1.4.6`.
3. Add `## [1.4.6] - 2026-12-25` to `CHANGELOG.md`.
4. Confirm automatic launch-time update check remains active in `src/app/_layout.tsx`
   (already wired: 2.5s post-launch + `AppState` `'active'` resume -> `UpdatePromptSheet`).
5. Run quality gates: `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
6. Run `npx expo prebuild --platform android --clean` (required per
   `rules/deployment.md` when removing `extra.cleartextHttpHosts`).
7. Build signed `arm64-v8a` release APK inside the 4 GiB systemd scope
   (`rules/build-rules.md`).
8. Verify APK signature (`apksigner verify --verbose --print-certs`).
9. Generate `update.json` (versionCode, versionName, GitHub Release `apkUrl`,
   `sha256`, `sizeBytes`, `notes`) and publish `v1.4.6` via `gh release create`
   with `PVVault-1.4.6-35.apk` + `update.json`.
10. Verify live `https://github.com/chromecodes/pvvault/releases/latest/download/update.json`
    matches local `versionCode`, `sha256`, and `sizeBytes`, and HEAD on `apkUrl`
    returns 200.
11. Write `docs/v1.4/1.4.6/patch_fixed.md`, commit, and push to `origin/master`.

## Out of scope

- No changes to vault encryption, backup format, or `scripts/serve-update.mjs`
  (still usable locally for LAN dev testing).
