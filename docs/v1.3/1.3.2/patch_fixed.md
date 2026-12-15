# Patch fixed — Scrollbar hold stays in fast mode (1.3.2)

**Patch:** 1.3.2
**Released:** 2026-12-16
**Version name:** `1.3.2` · **versionCode:** `22` · **runtimeVersion:** `1.3.2`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.2-22.apk`
**SHA-256:** `b7577dbc59142f885ce06a421fbc9ba11331e55183a9aec6490684ce909a4306`
**Size:** 101,797,863 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

The 1.3.1 centre hand-over is removed. The scrollbar now has exactly one
mode, per the field report:

- **Hold = fast mode until release, anywhere.** Any hold on the scrollbar
  strip (thumb or rail) captures, anchors progress at the current position,
  and fast-scrolls proportionally to finger delta for the whole hold —
  over the rail, off the strip, or in the centre of the screen. There is no
  pan mode, no mode switching, and no width tracking left in the component.
- Delta tracking from 1.3.1 is retained, so grabbing never snaps to the
  finger's absolute position or to either end; progress clamps at 0/1.
- Normal scrolling remains by dragging the list itself, off the strip.
- Bubble pill, coalesced scrolling, accessibility actions, thumb geometry,
  and the track bootstrap fix are unchanged from 1.3.1.

Deleted with the hand-over: `FastScrollMode`, `fastScrollModeForPointer`,
`fastScrollPanOffset`, `fastScrollGrabMode`, and their tests.

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **26 files / 303 tests passed** (fast-scroll suite rebuilt for single-mode delta behaviour) |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Builds ran under a systemd user scope with `MemoryMax=10G` (lowered from
12G at the operator's request after the 12G build was cancelled by a server
restart; Gradle heap caps unchanged inside the scope). Final build:
BUILD SUCCESSFUL in 6m 23s under the 10 GB cap.

## 3. Physical-device QA (OnePlus Nord AC2001, 8,632-item vault)

- Upgrade install `adb install -r` from 1.3.1/21 succeeded; 1.3.2/22
  reported, vault intact.
- **Grab thumb, end over the centre (down):** the identical diagonal stroke
  that settled at 63% under 1.3.1's pan hand-over settles at **86%** —
  pure fast-mode proportion, no restriction, no snap. Mid-drag screenshot
  (finger already off the rail towards centre) shows the accent thumb and
  horizontal “Sep 2025” bubble.
- **Grab thumb mid-list, drag up towards the centre:** from ~86% settles at
  **43%** — upward fast scrolling works anywhere, still foreground, still
  one mode.
- **Rail grab outside thumb (down 400 px):** settles at **23%** — anchored
  proportional delta, neither the old absolute snap (~80%) nor a jump.
- **Rightmost-column photo tap:** still opens the viewer (`3 / 8632`).
- One QA stroke starting at the extreme screen edge travelling left exited
  to the launcher: Android read it as the system edge-Back gesture (app
  process alive, no crash in logcat). This is a test-injection artefact of
  starting inside the gesture zone, not app behaviour; the gentler
  thumb-like diagonal above passed cleanly.
- **Screen capture:** turned OFF for QA screenshots, restored ON at the end —
  switch checked, assurance “blocked”, `adb screencap` returns zero bytes.

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 22), then
`npm run build:release -- arm64-v8a` with the usual heap caps inside the
10 GB scope. Published atomically via a `.tmp` copy + rename;
`pvvault-update.service` regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 22
  versionName: 1.3.2
  sha256: b7577dbc59142f885ce06a421fbc9ba11331e55183a9aec6490684ce909a4306
  sizeBytes: 101797863

HEAD /pvvault/releases/PVVault-1.3.2-22.apk
  HTTP/2 200
  content-length: 101797863
```

## 5. Follow-ups

- None blocking. If edge-start holds ever fight Android's gesture Back zone
  in hand use, the strip can be inset by the system gesture margin — not
  observed as a problem with thumb-centre grabs.
