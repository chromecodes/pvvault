# Patch fixed — Video controls overlapped by Info icon (1.3.6)

**Patch:** 1.3.6
**Released:** 2026-12-16
**Version name:** `1.3.6` · **versionCode:** `26` · **runtimeVersion:** `1.3.6`
**Implementation commit:** `5d24353`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.6-26.apk`
**SHA-256:** `23004ff368453cbdf6d191813d3f00cd773dc4ed12d32ada57be17326723ed27`
**Size:** 135,631,174 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

The viewer's bottom chrome row lifts by 108dp when the current item is a
video (`ViewerChrome` gains an `isVideo` prop from `ViewerModal`), clearing
the video player's own bottom control bar (seek row + transport controls,
≈102dp tall anchored to the screen edge). The Info button no longer covers
the Rotate control at the bar's right end. For images the layout is
unchanged (utility anchor stays hidden for videos as before, so only Info
moves, and only for video items).

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **27 files / 318 tests passed** |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Builds ran under `MemoryMax=4G` systemd scopes per operator instruction
(single worker; the first 4 GB attempt OOM-thrashed the Gradle daemon heap
at 1 GiB during R8 and was retried with a 2 GiB daemon heap + 512 MB Kotlin
daemon — BUILD SUCCESSFUL in 1m 26s incremental after the earlier full
native build was terminated by a server restart).

## 3. Device QA — honest limits

- Installed on the Nord (upgrade from 1.3.5, vault intact) and verified the
  **image** viewer is unchanged: Info button bounds `[923,2204][1046,2287]`
  at 1/8632, chrome otherwise identical.
- **Video playback could not be QA'd on this device**: the vault contains
  0 videos (Storage screen: “0 videos · 0 B”), so the lifted position is
  verified by geometry — the 108dp lift exceeds the measured ≈102dp
  control-bar height (seek row 26 + gap 8 + controls ≈44 + paddings 24),
  placing Info fully above the bar with margin, while image layout is
  untouched. If the bar ever grows (e.g. safe-area padding added to the
  player), revisit the offset near `ViewerChrome`'s bottom bar.

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 26), then
`npm run build:release -- arm64-v8a` inside a `MemoryMax=4G` scope.
Published atomically via a `.tmp` copy + rename; `pvvault-update.service`
regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 26
  versionName: 1.3.6
  sha256: 23004ff368453cbdf6d191813d3f00cd773dc4ed12d32ada57be17326723ed27
  sizeBytes: 135631174

HEAD /pvvault/releases/PVVault-1.3.6-26.apk
  HTTP/2 200
  content-length: 135631174
```

## 5. Follow-ups

- None blocking. Optional: import a short test video and eyeball the lifted
  Info position once (see §3).
