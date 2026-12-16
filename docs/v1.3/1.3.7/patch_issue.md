# Patch issue — Video swipe doesn't seek; overlay never auto-hides (1.3.7)

**Patch:** 1.3.7 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.6, versionCode 26
**Plan:** [patch_plan.md](./patch_plan.md)

## Field reports (user, on device)

1. "Video player swiping left and right does not seek forward or backward."
2. "The overlay of share, fav, close, menu and info does not disappear
   after sometime, it's always on."

## Root causes

- `VideoPlayer` had no horizontal pan gesture: horizontal drags were
  claimed by `PagerView` (page change) or ignored. Only double-tap ±10s
  and the seek bar could seek.
- The modal chrome (`chrome` state in `ViewerModal`) never hid for videos:
  `ViewerMediaPage` did not forward taps to the player (videos receive no
  `onTap`), so the modal overlay stayed on forever while the player's own
  chrome toggled independently — two unsynced visibility states.
