# Patch fixed — User-controlled screen-capture protection (1.2.7)

**Patch:** 1.2.7
**Released:** 2026-12-15
**Version name:** `1.2.7` · **versionCode:** `18` · **runtimeVersion:** `1.2.7`
**Implementation commit:** `7f3c5e7`
**Release tag:** `v1.2.7`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.2.7-18.apk`
**SHA-256:** `af37ece1a35ab3930883186db2bcaa7c3538e06a8299de3e21e2d54f848b504d`
**Size:** 101,767,067 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

PVVault's previously unconditional screen-capture prevention is now a
user-controlled preference in **Settings → Security**:

- **Prevent screenshots & recording** defaults to ON for first installs,
  missing preferences, corrupt values, and new devices.
- ON blocks screenshots, screen recordings, and visible recents previews via
  `expo-screen-capture` / Android `FLAG_SECURE`.
- Turning ON applies immediately. Turning OFF requires the specified
  confirmation dialog every time and disables repeated toggles while the native
  operation is pending.
- Settings shows truthful ON/OFF subtitles and a dynamic security-assurance row
  instead of claiming capture is always blocked.
- Native state changes are applied before Zustand/encrypted-DB persistence.
  Native failures keep or restore the protected state rather than persisting a
  less-secure preference.
- The `preventScreenCapture` setting uses the existing encrypted settings table
  and serialized preference write queue; no migration or new dependency was
  required.
- Backup restore filters this **device-local** key so a backup cannot silently
  change the current device's capture policy. Other settings restore normally.

Implementation files include `src/lib/screen-capture-policy.ts`,
`src/lib/store.ts`, `src/app/_layout.tsx`, `src/app/(tabs)/settings.tsx`, and
`src/lib/db.ts`.

## 2. Device-found startup issue and fix

Device QA found that the initial `preventScreenCaptureAsync()` call could
silently no-op when made before Expo had an attached Activity. The startup
controller therefore re-asserts the stored policy immediately after
`loadPrefs()`:

- protected preference → idempotent `preventScreenCaptureAsync('vault-policy')`;
- explicitly allowed capture → `allowScreenCaptureAsync('vault-policy')`.

This reconciliation closes the startup gap while preserving the user's stored
choice. After the fix, force-stop/relaunch QA confirmed the `SECURE` window flag
and zero-byte blocked ADB screenshots with prevention ON.

## 3. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass on the release commit and again on `master` |
| `npx expo lint` | pass on the release commit and again on `master` |
| `npx vitest run` | **23 files / 286 tests passed** on `master` |
| APK signature | **Verified**, APK Signature Scheme v2, `CN=PVVault, OU=Mobile, O=PVVault` |
| APK badging | `com.pvvault.app`, version `1.2.7`, versionCode `18`, minSdk 24, targetSdk 36 |

The 12 new tests cover fail-closed parsing, ON/OFF policy mapping and native
failure behavior, preference persistence, corrupt-value fallback, and
backup/restore preservation of the device-local choice.

## 4. Physical-device QA

Verified on the wireless-ADB OnePlus Nord AC2001:

- The signed release APK installed successfully; Android reports 1.2.7 /
  versionCode 18.
- With capture explicitly allowed through the confirmation flow, `screencap`
  captured real UI content.
- Re-enabling prevention changed the Settings copy, added `SECURE` to the
  PVVault window flags, and made `adb screencap` return zero bytes.
- Force-stop/relaunch preserved protection and the secure startup state.
- Backup/restore behavior was covered by persistence tests without modifying or
  wiping the user's real vault.
- The device was left with **Prevent screenshots & recording ON**; the release
  spot-check also confirmed `fl=LAYOUT_IN_SCREEN SECURE ...` on the PVVault
  window.

## 5. Build and publication

The worktree Android project was synced using non-clean Expo prebuild and built
successfully with `assembleRelease -PreactNativeArchitectures=arm64-v8a`.
Existing build caches were reused without editing the main checkout's native
project.

The APK was copied to the update directory through a non-`.apk` temporary file
and atomically renamed. `pvvault-update.service` regenerated the manifest.
Local and live endpoint checks confirm:

```text
GET /pvvault/update.json
  versionCode: 18
  versionName: 1.2.7
  sha256: af37ece1a35ab3930883186db2bcaa7c3538e06a8299de3e21e2d54f848b504d
  sizeBytes: 101767067
  notes: extracted from CHANGELOG.md [1.2.7]

HEAD /pvvault/releases/PVVault-1.2.7-18.apk
  HTTP/2 200
  content-type: application/vnd.android.package-archive
  content-length: 101767067
  accept-ranges: bytes
```

The live manifest hash and size exactly match the published local APK. The
release is available through the existing Tailscale in-app updater.

## 6. Follow-ups

- No open capture-toggle work remains for this patch.
- The V1.3 minimalist viewer and Settings redesign remains a separate feature
  release and is not included in 1.2.7.
