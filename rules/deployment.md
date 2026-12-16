# Deployment rule — Tailscale update server

How release builds ship. Process detail lives in
[`docs/v1.0/deployment-and-updates.md`](../docs/v1.0/deployment-and-updates.md);
build constraints live in [`build-rules.md`](./build-rules.md). This file is
the normative shortcut — follow it exactly.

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

## Rules

1. **Versions first.** Bump `expo.version` + `package.json` version,
   `expo.android.versionCode` strictly +1 on every release APK (never reset
   on major/minor), `runtimeVersion` to match `expo.version` when native
   code/config changes. Add the `## [<version>] - YYYY-MM-DD` changelog
   section before publishing.
2. **Gates before build.** `npx tsc --noEmit`, `npx expo lint`,
   `npx vitest run` must pass. Sync native metadata without `--clean`
   unless the AGENTS prebuild policy says otherwise.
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
