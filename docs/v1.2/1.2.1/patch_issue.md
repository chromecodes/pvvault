# Patch issue — In-app updates rejected plain-HTTP tailnet URLs (1.2.1)

**Patch:** 1.2.1 (from 1.2.0 / `versionCode` 11)
**Type:** bug
**Status:** fixed in 1.2.1 (`versionCode` 12) — see [patch_fixed.md](./patch_fixed.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: this patch predates the patch-version docs rule
> (`AGENTS.md` → "Docs & patch-version workflow"). The three files in this
> folder were reconstructed on 2026-12-14 from git history (`a1c6497`,
> `530e0ee`), `CHANGELOG.md` and `docs/v1.2/logs/`, not written during the
> patch.

---

## 1. Expected behavior

The app's update-URL policy explicitly allows self-hosted update servers on
the tailnet (plain `http://100.x.y.z/...` Tailscale IPs). Pointing Settings →
Updates at such a server must let the app fetch `update.json` and download the
APK. SHA-256 + size verification of the downloaded APK stays mandatory.

## 2. Actual behavior

The update-fetch path rejected plain-HTTP URLs: the Android build forbade all
cleartext traffic (default `usesCleartextTraffic=false` network security
config), so requests to `http://100.x.x.x` update servers never left the app.
Only HTTPS endpoints worked, defeating the self-hosted distribution blueprint
(`docs/v1.0/deployment-and-updates.md`).

## 3. Root cause

No Android cleartext exception existed for the tailnet IP(s). A blanket
`usesCleartextTraffic="true"` was not acceptable — everything else must stay
HTTPS-only.

## 4. Defects found for this patch

- **ERR (updates) — cleartext blocked for tailnet IPs**: fixed by a config
  plugin (`plugins/with-tailscale-cleartext.js`, commit `a1c6497`) that permits
  cleartext **only** to the configured Tailscale node IP(s).
- **Follow-up consolidation** (commit `530e0ee`, same day, one minute later):
  the allow-list was moved into the existing `plugins/with-vault-security.js`
  (`extra.cleartextHttpHosts` in `app.json`) instead of a dedicated plugin file.
  The standalone `with-tailscale-cleartext.js` file was removed later, in the
  1.2.4 release commit (`deca3c5`). Both commits are contained in the published
  1.2.1 APK (built 2026-12-13 04:16, after `530e0ee`).
