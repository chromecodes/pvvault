# Patch plan — Cleartext allow-list for Tailscale update servers (1.2.1)

**Status:** implemented — release 1.2.1 (`versionCode` 12); evidence in
[patch_fixed.md](./patch_fixed.md)
**Target release:** 1.2.1 — patch (bug fix; `versionCode` 12)
**Issue:** [patch_issue.md](./patch_issue.md)
**Closure:** [patch_fixed.md](./patch_fixed.md)

> Backfill note: reconstructed on 2026-12-14 from git history (`a1c6497`,
> `530e0ee`) and the 1.2.x logs; the patch predates the docs rule.

---

## 1. Scope

Permit Android cleartext HTTP **only** to the configured Tailscale node
IP(s) so self-hosted update servers at `http://100.x.y.z` work. Everything
else stays HTTPS-only. SHA-256 + size verification of downloaded APKs is
unchanged.

## 2. Design

- A config plugin injects a network-security-config / cleartext permit
  limited to the tailnet IP(s) from `app.json` (no hardcoded IPs in the
  manifest).
- Follow-up (`530e0ee`): fold the injection into `plugins/with-vault-security.js`
  via `extra.cleartextHttpHosts` rather than a separate plugin file, keeping
  all security posture in one place.

## 3. Phases

1. Add the cleartext allow-list config plugin (commit `a1c6497`).
2. Consolidate into `with-vault-security` (`extra.cleartextHttpHosts`),
   trim `app.json` (commit `530e0ee`).
3. Bump `1.2.0` → `1.2.1`, `versionCode` 11 → 12; CHANGELOG entry; release
   build; publish to the self-hosted update server.

## 4. Tests / acceptance criteria

- Update fetch against a plain-HTTP tailnet URL succeeds (allowed) while any
  other cleartext host stays blocked.
- APK SHA-256 + size verification path untouched.
- Release gates (`tsc`, `expo lint`, `vitest`) before build.
