# Patch fixed — Minimalist viewer, Settings redesign & gallery fast-scroll (1.3.0)

**Patch:** 1.3.0
**Released:** 2026-12-15
**Version name:** `1.3.0` · **versionCode:** `20` · **runtimeVersion:** `1.3.0`
**Implementation commit:** `28e4755`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md) · **Design:** [../plan.md](../plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.0-20.apk`
**SHA-256:** `9056ae67b7e031d325be88a085f6ed85a7a62fe91d1535de0473be18c1a5f7b6`
**Size:** 101,797,691 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

versionCode 20 (not 19): an intermediate 1.3.0/19 build was pushed to the
testing server mid-development, before the device-found fixes in this patch
landed, so the formal release bumps the code to stay strictly increasing.

---

## 1. What was delivered

- **Minimalist media viewer** — Favorite and Share beside the hamburger at
  the top right, Info floating bottom-right, and a bottom-left utility anchor
  opening a compact horizontal tray (Enhance, Add to queue, Original/Enhanced)
  to the right. The hamburger sheet keeps Find similar, Move to folder, and
  Delete. Safe-area aware translucent circular controls replace the seven-
  action bottom bar; enhancement progress uses a quiet bottom status pill.
  Implemented via `src/components/viewer/*` with the pure action model in
  `src/lib/viewer-actions.ts`; `ViewerModal` remains the public component.
- **Horizontal paging fixed at base zoom** — the zoom-pan gesture in
  `ZoomableImage` now activates only above 1× instead of consuming swipes
  meant for the pager.
- **Redesigned Settings** — compact vault overview (one summary card) leading
  to Appearance, Library & stories, Enhance, Privacy & backup, and System &
  about screens under `src/app/(tabs)/settings/`, backed by the shared kit in
  `src/components/settings/` and the inventory in
  `src/lib/settings-navigation.ts`. Every legacy preference/control moved
  exactly once; handlers and persistence are unchanged.
- **Screen-capture toggle relocated** to Settings → Privacy & backup with the
  1.2.7 behavior preserved (default ON, confirmation to disable, fail-closed
  native-first apply, device-local across backup/restore). Restore now also
  rehydrates the other restored preferences immediately.
- **Gallery fast scrollbar rewritten** (`src/lib/fast-scroll.ts`,
  `FastScroller.tsx`): native indicator hidden (exactly one indicator),
  wider touch strip, grab offset preserved (no snap-to-center), rAF-coalesced
  `scrollToOffset`, 5%-step percent readout, month bubble following the
  thumb, accessibility increment/decrement actions, and rail taps outside the
  thumb passed through to the list. Includes the bootstrap fix (track height
  seeded from the FlashList viewport callback) found on device — without it
  the custom handle never mounted.
- **Bottom tab bar** sized from safe-area insets so labels are no longer
  clipped on the Nord.

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **26 files / 301 tests passed** (new: `viewer-actions`, `settings-navigation`, `fast-scroll`) |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |
| APK badging | `com.pvvault.app`, version `1.3.0`, versionCode `20`, minSdk 24, targetSdk 36 |

## 3. Physical-device QA (OnePlus Nord AC2001, wireless ADB, 8,632-item vault)

- Upgrade install `adb install -r` from the versionCode-19 testing build
  succeeded; Android reports 1.3.0 / versionCode 20 and the vault opened
  intact (8,632 items).
- **Settings:** overview renders with the compact vault summary and five
  destinations; bottom-tab labels fully visible (previously clipped).
- **Viewer:** Close/position/Favorite/Share/More top row, utility anchor
  bottom-left and Info bottom-right present with correct labels. Utility tray
  opens rightward with Enhance + queue icons. More sheet lists only Find
  similar / Move to folder / Delete. Info sheet opens with copy controls and
  Android back returns to the viewer (not out of it). Favorite toggles
  Add → Remove → Add (restored). Single tap hides/shows chrome. Paging works
  forward and back (`1 / 8632` ↔ `2 / 8632`). After double-tap zoom, a
  horizontal swipe pans without changing page. Swipe-down at base zoom
  dismisses to the gallery.
- **Fast scroll (final build):** drag from the top of the rail to near the
  bottom settles at 89% with the month bubble (e.g. “Oct 2025”) tracking the
  accent thumb mid-drag and a single indicator visible; dragging back up
  settles at 0% beneath the “Dec 2026” header. Tapping a photo in the
  rightmost column still opens it (`3 / 8632`). Note: during a fast drag
  across thousands of items FlashList cells render blank until settle; the
  thumb, bubble, and percent readout provide the feedback, and content
  renders on release.
- **Screen capture:** left OFF only for QA screenshots, then restored ON —
  switch checked, “Screenshots, screen recordings and recents previews are
  blocked” assurance shown, and `adb screencap` returns zero bytes. The
  device was left with protection ON.
- QA was initially blocked by the phone's Pocket Mode (device state, not an
  app defect); exited via its on-screen tap sequence before testing.

## 4. Build and publication

Synced with non-clean `npx expo prebuild --platform android` (versionCode
20), then built with
`npm run build:release -- arm64-v8a -Pkotlin.daemon.jvmargs=-Xmx1536m -Dorg.gradle.workers.max=3 -Dorg.gradle.jvmargs=-Xmx2048m`
(BUILD SUCCESSFUL). The APK was copied into
`~/pvvault-updates/releases/` through a non-`.apk` temporary file and
atomically renamed; `pvvault-update.service` regenerated the manifest
(highest versionCode wins). Live endpoint verification:

```text
GET /pvvault/update.json
  versionCode: 20
  versionName: 1.3.0
  sha256: 9056ae67b7e031d325be88a085f6ed85a7a62fe91d1535de0473be18c1a5f7b6
  sizeBytes: 101797691
  notes: extracted from CHANGELOG.md [1.3.0]

HEAD /pvvault/releases/PVVault-1.3.0-20.apk
  HTTP/2 200
  content-type: application/vnd.android.package-archive
  content-length: 101797691
```

The live manifest hash and size exactly match the published local APK.

## 5. Follow-ups

- Run the destructive/long-running remainder of the `plan.md` §6 matrix
  (vault deletion, backup round-trip, index rebuilds, real enhancement runs)
  against a disposable fixture vault when next touched; handlers were moved
  without behavior change.
- Device-to-device sharing (previously pencilled in for 1.3.0 in the old
  v1.1 roadmap) remains deferred to its own future version.
