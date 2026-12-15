# Patch fixed — Gallery fast scrollbar rebuilt (1.3.1)

**Patch:** 1.3.1
**Released:** 2026-12-16
**Version name:** `1.3.1` · **versionCode:** `21` · **runtimeVersion:** `1.3.1`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.1-21.apk`
**SHA-256:** `fdd954086d337a55eb8b3c6a96cf84cc6b03a5e069c81a7bdcfff3883bbacbb7`
**Size:** 101,799,623 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

`FastScroller.tsx`, `fast-scroll.ts`, and their test were deleted and rebuilt
from scratch behind the same handle/prop interface, so `GalleryScreen` and
the folder screen needed no changes.

- **No more snap-to-end.** The old move-capture that stole any vertical drag
  near the right edge and mapped the finger's absolute Y is gone. A thumb
  drag now tracks finger *delta* from the grab anchor, so the pointer can be
  anywhere — off the rail, past the track bounds, over the centre — without
  the thumb jumping; progress only clamps at 0/1.
- **Centre pan handover.** Sliding the pointer from the rail towards the
  centre (past 150 dp from the edge, hysteresis at 110 dp) switches the drag
  to natural pan scrolling: the offset follows the finger 1:1, so swiping
  down in the centre scrolls the content down, as the user asked. Sliding
  back to the rail restores fast mode. Switches re-anchor; the thumb renders
  white in pan mode and accent in fast mode.
- **Rail drags stay natural.** Because the strip is an overlay sibling that
  list touches cannot fall through (confirmed on device during this patch),
  a drag starting on the rail outside the thumb becomes a locked pan drag —
  1:1 list-style scrolling, never a jump, never fast mode.
- **Bubble rebuilt.** A fixed-height horizontal pill with a caret, rendered
  in the full-width overlay beside the thumb and positioned by the same
  `Animated.Value` (smooth travel, no 5%-step jumps). Text no longer wraps
  vertically.
- Retained: rAF-coalesced scrolling, coarse accessibility percent,
  increment/decrement actions, month-from-nearest-item label, and the 1.3.0
  track-height bootstrap fix.

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass (no warnings) |
| `npx vitest run` | **26 files / 308 tests passed** (fast-scroll suite rebuilt: delta clamping, pan direction, grab mode, mode hysteresis) |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Builds ran under a systemd user scope with `MemoryMax=12G` per operator
instruction (Gradle daemon and Kotlin caches had pushed the 14 GiB host to
13 GiB used); both builds completed successfully under the cap.

## 3. Physical-device QA (OnePlus Nord AC2001, 8,632-item vault)

- Upgrade install `adb install -r` from 1.3.0/20 succeeded; 1.3.1/21
  reported, vault intact.
- **Rail swipe outside thumb** (top, swipe up starting on the rail): the list
  scrolled naturally (month header left the viewport), percent stayed at the
  coarse 0% — no jump towards the finger position and no snap to the end.
  (The first rebuild iteration failed this — rail touches died on the strip —
  which is what the locked-pan rail mode fixes; retested pass.)
- **Thumb drag to the bottom:** settled at 88%. Mid-drag screenshot shows the
  new horizontal pill bubble (“Sep 2025”) with caret pointing at the accent
  thumb, single indicator on the rail.
- **Grab thumb, move to centre, continue down:** settled at 63%, where a
  fast-only mapping of the same stroke would have reached ~86% and the old
  absolute mapping snapped to the end — the pan handover engages and the
  continued downward finger decreases the offset, as intended.
- **Rightmost-column photo tap:** still opens the viewer (strip does not
  steal column taps).
- **Screen capture:** left OFF (user setting) for QA and restored ON at the
  end — switch checked, assurance reads “blocked”, `adb screencap` returns
  zero bytes. Device left with protection ON.

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 21), then
`npm run build:release -- arm64-v8a` with the usual heap caps inside the
12 GB scope. Published atomically via a `.tmp` copy + rename;
`pvvault-update.service` regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 21
  versionName: 1.3.1
  sha256: fdd954086d337a55eb8b3c6a96cf84cc6b03a5e069c81a7bdcfff3883bbacbb7
  sizeBytes: 101799623

HEAD /pvvault/releases/PVVault-1.3.1-21.apk
  HTTP/2 200
  content-length: 101799623
```

## 5. Follow-ups

- None blocking. If the centre-pan direction ever feels wrong in hand use,
  the switch thresholds are single constants
  (`FAST_SCROLL_PAN_ENTER_FROM_RIGHT` / `..._EXIT_...` in `fast-scroll.ts`).
