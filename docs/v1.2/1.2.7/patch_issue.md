# Patch issue — Screen-capture protection is unconditional and untruthful in Settings

**Patch:** 1.2.7 (from 1.2.6 / `versionCode` 17)
**Type:** feature (small, user-facing security preference)
**Status:** fixed and released 2026-12-15
**Plan:** [patch_plan.md](./patch_plan.md)

---

## 1. Expected behavior

- Screen-capture protection (Android `FLAG_SECURE` via `expo-screen-capture`) is
  a **user-controlled preference** in the existing Settings → Security section:
  **Prevent screenshots & recording**, placed beside/below the app-lock control.
- Default **ON** on first install, when the preference is missing or corrupt,
  and on new devices.
- **ON**: screenshots, screen recordings, and the recents preview are blocked.
  Subtitle: `Screenshots, screen recordings and recents previews are blocked.`
- **OFF**: capture is possible. Subtitle:
  `Vault content can appear in screenshots, recordings and recents.`
- Turning ON applies immediately (no confirmation).
- Turning OFF asks every time:
  - Title `Allow screenshots and recordings?`
  - Body `Other apps and people with access to this device may capture vault media. Your recents preview will also become visible.`
  - Buttons `Cancel` (default) and `Allow capture`.
- While a native operation is pending the toggle is disabled (no repeated toggles).
- The preference is **device-local**: a backup/restore must not silently weaken
  the current device's protection.

## 2. Actual behavior

- `src/app/_layout.tsx` calls `usePreventScreenCapture()` unconditionally at the
  root, so every user gets protection and no one can turn it off.
- Settings shows a static `SecurityRow` claiming
  `Screenshots and recents preview blocked`, which becomes a lie the moment the
  preference exists and is off.
- `dumpBackupData()` exports **all** settings and `restoreBackupData()`
  restores **every** key, so once the preference exists a backup restore would
  overwrite the current device's choice.

## 3. Reproduction

1. Open Settings → Security: protection is always on, no control exists.
2. (After adding a preference naively) restore a backup from another device:
   the current device's capture policy silently changes to the backed-up value.

## 4. Root causes

1. The startup path hard-codes the hook with no key, no persistence, and no way
   to reconcile a stored user choice after `loadPrefs()` runs.
2. The Security section has only static informational rows — no dynamic capture
   control.
3. Backup/restore treats every settings row as device-portable; capture
   protection is a device-local security decision and must be filtered on
   restore.
