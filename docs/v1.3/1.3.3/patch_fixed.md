# Patch fixed — Normal scrolling restored + viewer neighbour preload (1.3.3)

**Patch:** 1.3.3
**Released:** 2026-12-16
**Version name:** `1.3.3` · **versionCode:** `23` · **runtimeVersion:** `1.3.3`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.3-23.apk`
**SHA-256:** `5e417644051e9653ddf0a15831b43b41a62c6f344d03432930826b35c7f7e3b3`
**Size:** 101,798,347 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

- **Normal scrolling fixed.** `FastScroller.applyProgress` no longer calls
  `scrollToOffset` for updates driven by native scroll events; it writes
  offsets only while the scrollbar itself is being held. Thumb tracking
  during normal scrolling is unchanged. This removes the frame-old offset
  echo that cancelled the user's drag and damped momentum.
- **Viewer neighbour preload** (added by request during this patch): on page
  change the viewer prefetches the previous and next images with
  `expo-image`'s `Image.prefetch`, using the same original/enhanced URI the
  pager would render for each neighbour, de-duplicated so settled pages
  don't re-prefetch. Videos are skipped.

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **26 files / 303 tests passed** |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Build ran under a systemd user scope with `MemoryMax=10G` (operator
instruction carried over from 1.3.2): BUILD SUCCESSFUL in 7m 12s.

## 3. Physical-device QA (OnePlus Nord AC2001, 8,632-item vault)

Slow-swipe measurements (800 ms swipes, no fling), month-header bounds and
screenshot template matching:

| Test | 1.3.2 (buggy) | 1.3.3 (fixed) |
|---|---|---|
| Slow up-swipe, 400 px finger travel | header moved 54 px | content moved **394–401 px** (template match, score 1.000) |
| Slow up-swipe, 800 px | — | header exits viewport (full travel) |
| Slow down-swipe, 800 px (return) | — | header back to y 490 vs 505 at top (full travel, both directions 1:1) |
| Fast up-fling | damped | header exits viewport (momentum intact) |

- **Fast scroll regression:** thumb drag settles at 91%; single-mode hold
  behaviour from 1.3.2 unchanged.
- **Viewer preload:** paging forward twice lands on rendered images
  (counter `3 / 8632`; page screenshots have full photographic pixel
  distribution, not blank frames). No errors in logcat during paging.
- **Upgrade install** `adb install -r` from 1.3.2/22 succeeded; vault intact.
- **Screen capture:** OFF for QA, restored ON at the end — switch checked,
  assurance “blocked”, `adb screencap` zero bytes. Device left protected.
- QA was briefly interrupted by the phone auto-locking (pattern lock) during
  the build wait; the user unlocked it and QA resumed. No app involvement.

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 23), then
`npm run build:release -- arm64-v8a` with the usual heap caps inside the
10 GB scope. Published atomically via a `.tmp` copy + rename;
`pvvault-update.service` regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 23
  versionName: 1.3.3
  sha256: 5e417644051e9653ddf0a15831b43b41a62c6f344d03432930826b35c7f7e3b3
  sizeBytes: 101798347

HEAD /pvvault/releases/PVVault-1.3.3-23.apk
  HTTP/2 200
  content-length: 101798347
```

## 5. Follow-ups

- None blocking. Preload currently covers ±1 neighbours exactly as
  requested; widening to ±2 is a one-line change in `ViewerModal` if
  fast paging ever outruns it.
