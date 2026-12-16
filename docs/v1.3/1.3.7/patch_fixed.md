# Patch fixed — Video swipe-seek + auto-hiding overlay (1.3.7)

**Patch:** 1.3.7
**Released:** 2026-12-16
**Version name:** `1.3.7` · **versionCode:** `27` · **runtimeVersion:** `1.3.7`
**Implementation commit:** `41c0e76`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.7-27.apk`
**SHA-256:** `0344959db0017bc82d8e8e3afc154c958a501ddf605dcda6a21c3d7fff4f4572`
**Size:** 135,635,042 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

- **Horizontal swipe-to-seek** in `VideoPlayer`: a new exclusive-axis pan
  gesture scrubs ±(½ duration per full-width swipe), clamped, with a signed
  HUD readout while scrubbing and commit on release. Inert while
  pinch-zoomed; double-tap ±10s, vertical brightness/volume, pinch, and the
  seek bar are unchanged. `PagerView` scrolling is disabled while a video is
  active (`scrollEnabled={!isVideo}`) so horizontal swipes seek instead of
  paging — close/back to the gallery to change items.
- **Unified, auto-hiding chrome**: the modal now owns overlay visibility for
  videos too (`ViewerMediaPage` forwards taps; `VideoPlayer` renders from
  the shared `chromeVisible` prop). During playback the overlay (close /
  favorite / share / menu / info + player controls) auto-hides after 3s
  idle and returns on any tap; the timer resets on interaction and is
  suppressed while sheets/tray/drawer are open. Images keep tap-to-toggle
  with no timer.

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **27 files / 318 tests passed** |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Builds ran under `MemoryMax=4G` scopes per operator instruction
(single worker; the first 4 GB attempt thrash-failed R8 at a 1 GiB daemon
heap and was retried at 2 GiB daemon / 512 MB Kotlin / Metro capped at
1 GB — BUILD SUCCESSFUL in 5m 27s).

## 3. Physical-device QA (OnePlus Nord AC2001)

A generated 8s test clip was imported through the app picker for playback
QA (the vault's own 58:45 video was left untouched). UIAutomator returns an
empty hierarchy over the video surface, so verification is by timed
screenshots with pixel-zone analysis:

- **Auto-hide**: bright-icon pixel counts in chrome zones dropped to
  exactly zero after 4s idle (share/fav/menu 1745 → 0, Info 1206 → 0,
  close 494 → 0) and returned identically on tap (1745 / 2197 / 494) —
  the overlay hides and reappears as one synced layer.
- **Swipe-seek**: mid-swipe screenshot shows the seek HUD (centre-zone
  mean|diff| 38.0 vs ~8.3 motion baseline of the playing test pattern);
  pager did not change page during the horizontal swipe.
- **Image regression**: paging 1/8632 → 2/8632 and Info button bounds are
  unchanged.
- Capture protection was turned OFF for these screenshots and **restored
  ON** at the end (switch checked, “blocked” assurance, `adb screencap`
  zero bytes). The generated test clip remains in the vault's Videos tab
  and can be deleted from there like any import.

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 27), then
`npm run build:release -- arm64-v8a` inside a `MemoryMax=4G` scope.
Published atomically via a `.tmp` copy + rename; `pvvault-update.service`
regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 27
  versionName: 1.3.7
  sha256: 0344959db0017bc82d8e8e3afc154c958a501ddf605dcda6a21c3d7fff4f4572
  sizeBytes: 135635042

HEAD /pvvault/releases/PVVault-1.3.7-27.apk
  HTTP/2 200
  content-length: 135635042
```

## 5. Follow-ups

- None blocking. If pager-swipe paging from a video is ever missed, a
  prev/next affordance can be added to the player chrome without touching
  the scrub gesture.
