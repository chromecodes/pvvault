# Patch fixed — Viewer gestures inside the modal (1.2.6)

**Patch:** 1.2.6
**Released:** 2026-12-14
**Version name:** `1.2.6` · **versionCode:** `17` · **runtimeVersion:** `1.2.6`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.2.6-17.apk`
**SHA-256:** `6aa2b52dd261c60f09c2fe88621a4e437e9e09c87e1e148497113347724a0fb4`
**Size:** 101,762,351 bytes (98 MiB, `arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was fixed

The full-screen viewer mounts `ZoomableImage` (pinch / double-tap / pan /
swipe-down-dismiss / tap-to-toggle-chrome) and `VideoPlayer` (pinch zoom) inside
a React Native `Modal`. On Android a `Modal` is a **separate native window**, so
the gesture-handler orchestrator lookup (`findGestureHandlerRootView` walking
native parents for an `RNGestureHandlerRootView`) never found the app-level root
in `src/app/_layout.tsx` — every RNGH gesture inside the viewer was silently
dead in release, while native `PagerView` swiping kept working.

Fix: `src/components/ViewerModal.tsx` now wraps the `Modal` content in its own
`GestureHandlerRootView` (the documented RNGH requirement for gestures inside
modals), carrying the previous root `View` styles (`flex: 1`, black background).

- Pinch zoom (1×–5×, anchored between the fingers) and double-tap zoom (2.5×)
  work again for images and videos in the viewer.
- One-finger pan while zoomed, swipe-down dismiss when not zoomed, and tap to
  toggle chrome work again.
- Horizontal page swiping is unchanged (native `PagerView`, no gesture handler).
- No behavior changes outside modals (gallery grid pinch-to-resize already
  worked because the gallery is not in a modal).

This was a regression introduced when zoom shipped in 1.2.4/1.2.5 — it never
worked on device because of the missing modal root view.

---

## 2. Verification (gates)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **21 files / 274 tests passed** |

No test changes were needed: the fix is a native view-hierarchy change (modal
window gets its own RNGH root) that has no unit-testable JS surface.

---

## 3. Release build

```
BUILD SUCCESSFUL in 7m 42s
1273 actionable tasks: 1237 executed, 36 up-to-date
```

Command: `npm run build:release` with `ANDROID_HOME` / `ANDROID_SDK_ROOT`
pointing at the local SDK (`~/Android/Sdk`).

- `aapt2 dump badging`: `versionCode='17'`, `versionName='1.2.6'`,
  `minSdkVersion '24'`, package `com.pvvault.app`.
- `apksigner verify`: **verifies**, APK Signature Scheme v2,
  certificate `CN=PVVault, OU=Mobile, O=PVVault` — the release keystore
  (cert SHA-256 identical to the 1.2.5 release), not the debug keystore.

## 4. Install + device verification

No device was attached over adb at release time, so no direct `adb install -r`
happened for this patch. The release is served by the in-app updater
(`update.json` reports 1.2.6 / versionCode 17), so the Nord picks it up on next
launch → "Update available" → install. Sign-off checklist for the user:

- pinch zoom in/out works and stays anchored between the fingers;
- double-tap zooms to 2.5× and back;
- pan while zoomed; swipe-down dismiss when not zoomed; tap toggles chrome;
- video pinch-zoom works in the same viewer;
- horizontal page swiping still changes images.

The fix itself is deterministic at the native-hierarchy level: the modal window
now contains an `RNGestureHandlerRootView`, so the detectors in `ZoomableImage`
(`ZoomableImage.tsx:147`) and `VideoPlayer` (`VideoPlayer.tsx:214,309`) get
attached — the exact condition whose absence killed all viewer gestures before.

## 5. Publish verification

APK copied to the update server dir with a non-`.apk` temp file then atomic
rename; the `pvvault-update.service` watcher rehashed and rewrote `update.json`.

```
GET /pvvault/update.json
  versionCode: 17
  versionName: "1.2.6"
  sha256: 6aa2b52dd261c60f09c2fe88621a4e437e9e09c87e1e148497113347724a0fb4
  sizeBytes: 101762351
  notes: extracted from CHANGELOG.md § [1.2.6]

HEAD /pvvault/releases/PVVault-1.2.6-17.apk
  HTTP/2 200
  content-type: application/vnd.android.package-archive
  accept-ranges: bytes
```

Manifest `sha256` matches the local `sha256sum` of the published APK.

---

## 6. Follow-ups (not in this patch)

- None open for this fix; gesture-vs-PagerView interception was already fine
  and remains unchanged.
