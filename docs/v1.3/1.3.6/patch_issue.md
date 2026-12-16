# Patch issue — Video controls overlapped by Info icon (1.3.6)

**Patch:** 1.3.6 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.5, versionCode 25
**Plan:** [patch_plan.md](./patch_plan.md)

## Field report (user)

> "The video player control got overlapped by the new Info icon position."

## Root cause

The 1.3.0 viewer chrome places Info as a 44dp circular button at
bottom-right (`bottom: max(inset,12)+12`). The video player's own bottom
chrome (seek row + transport controls, ≈102dp tall anchored to the screen
edge, no safe-area lift) occupies the same corner — its Rotate button (last
in the space-between controls row) sits exactly under the Info button.
Images are unaffected because they have no bottom control bar.
