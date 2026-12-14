# Patch plan — User-controlled screen-capture protection

**Patch:** 1.2.7 — feature patch (`versionCode` 18)
**Issue:** [patch_issue.md](./patch_issue.md)
**Scope:** move capture prevention from an unconditional root hook to a
persisted, user-controlled policy with a fail-closed startup, a Settings
toggle, and restore-safe persistence.

---

## 1. Design

### Policy helper (new: `src/lib/screen-capture-policy.ts`)

Pure, testable helper with no native imports:

- `CAPTURE_POLICY_KEY = 'vault-policy'` — single `expo-screen-capture` key used
  everywhere so `preventScreenCaptureAsync` / `allowScreenCaptureAsync`
  cannot fight each other.
- `parseCapturePref(value: string | null | undefined): boolean` —
  `'0'` → `false` (user explicitly allowed capture); `null`, `undefined`,
  `''`, anything else (including corrupt values) → `true` (**fail closed**).
- `applyCapturePolicy(allowed: boolean, api)` → calls
  `api.preventScreenCaptureAsync(key)` when protection must be on,
  `api.allowScreenCaptureAsync(key)` when allowed; resolves
  `{ ok: boolean, protected: boolean }`, catching native failures so callers
  can keep the UI secure.

### Store + persistence (`src/lib/store.ts`)

- New Zustand mirror field `preventScreenCapture: boolean` (default `true`) +
  `setPreventScreenCapture(v: boolean)` which queues
  `preventScreenCapture` = `'1' | '0'` through the existing serialized pref
  write queue. No DB migration (settings table is a KV store).
- `loadPrefs()` reads the key with the same fail-closed parse and stores the
  reconciled value.
- Native apply happens **before** the store updates: the Settings screen (and
  the root reconciliation) await `applyCapturePolicy` first and only call
  `setPreventScreenCapture` on success. A native failure leaves the state ON
  (and, for OFF→ON, re-applies prevention) and surfaces an error; the DB never
  receives a less-secure value than the native truth.

### Startup (`src/app/_layout.tsx`)

- Replace the unconditional `usePreventScreenCapture()` with:
  1. Synchronous `preventScreenCaptureAsync(CAPTURE_POLICY_KEY)` fired during
     module/root init — before `loadPrefs()` — so there is no insecure gap over
     splash, lock screen, or the initial vault render (the hook itself only
     fired on mount anyway).
  2. After `loadPrefs()`, reconcile: stored value protected →
     `preventScreenCaptureAsync(key)` (idempotent); stored allowed →
     `allowScreenCaptureAsync(key)`.
- AppState background/foreground cycles and root re-renders do not re-apply the
  policy (the Android window flag persists for the process), so there is no
  flicker and no fighting the user's setting.

### Settings UI (`src/app/(tabs)/settings.tsx`)

In Security, directly below the app-lock row:

- `Prevent screenshots & recording` row with a `Switch` + dynamic subtitle
  (exact strings from the issue) and a disabled/busy state while the native
  call is in flight.
- ON: immediate apply → then persist.
- OFF: `Alert.alert` confirmation every time with the exact title/body/buttons,
  `Cancel` as the cancel button; only `Allow capture` proceeds with the same
  apply-then-persist path.
- Replace the static `Screenshots and recents preview blocked` SecurityRow with
  a dynamic one (check vs. open-eye icon + truthful text per state).

### Backup/restore (`src/lib/db.ts`)

- `restoreBackupData()` filters the `preventScreenCapture` key out of
  `data.settings` so the current device's value (and its native policy, already
  active since startup) stays untouched; other restored settings re-hydrate
  exactly as before.
- `dumpBackupData()` is unchanged — the backup format keeps including the key
  (harmless, forward-compatible), it is simply ignored on restore.

### Versioning

- `app.json`: `version` 1.2.7, `runtimeVersion` 1.2.7, Android
  `versionCode` 18; `package.json` version 1.2.7; `CHANGELOG.md` entry.
- No native packages added; `expo-screen-capture ~58.0.6` is already installed
  (SDK 58 docs consulted; blocking needs no permissions).

## 2. Tests (`src/lib/__tests__/`)

- `screen-capture-policy.test.ts` — parse default-ON for missing/invalid
  values; apply-mapping calls the right API with the shared key and survives a
  native rejection (failure keeps protection, does not persist).
- `prevent-capture-persistence.test.ts` — real-DB (node:sqlite adapter, same
  pattern as `favorite-persistence.test.ts`): store/load round-trip of
  `'1' | '0'`, corrupt value loads as ON, and a restore whose backup carries a
  different `preventScreenCapture` value leaves the device row untouched while
  other settings restore.

## 3. Phases

1. Policy helper + tests.
2. Store field + `loadPrefs` + restore filter + persistence tests.
3. Root startup reconciliation.
4. Settings toggle UI + dynamic SecurityRow.
5. Version bumps + changelog.
6. Quality gates: `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
7. Device QA on the OnePlus Nord (non-destructive; see issue checklist):
   ON blocks capture + recents preview; disable via confirmation enables
   capture; re-enable restores protection; force-stop/relaunch keeps the
   choice with secure startup. Device left with prevention ON.
8. Report; `patch_fixed.md` and release steps are out of scope until release.

## 4. Acceptance criteria

- [ ] Default ON on first install / missing / corrupt preference.
- [ ] ON/OFF behave with the exact dialog copy and busy/disabled state.
- [ ] Native failure never persists an unprotected state.
- [ ] Restore leaves the device's `preventScreenCapture` value untouched.
- [ ] Static SecurityRow replaced with truthful dynamic text.
- [ ] All three quality gates pass; device verified.
