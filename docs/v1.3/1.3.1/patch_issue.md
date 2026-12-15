# Patch issue — Gallery fast scrollbar snaps & unusable centre drag (1.3.1)

**Patch:** 1.3.1 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.0, versionCode 20
**Plan:** [patch_plan.md](./patch_plan.md)

## Field report (user, on device)

1. **Snaps to the end when the finger leaves the scroll line.** Starting a
   scroll near the right edge and letting the finger hover/move outside the
   scrollbar strip jumps the gallery to the end.
2. **Centre drag does not scroll.** Grabbing the scrollbar, moving the finger
   towards the centre of the screen, and swiping down does not scroll the
   list naturally.
3. **Month bubble is ugly.** The drag bubble renders its text vertically,
   one character per line.

## Root causes (from the 1.3.0 implementation)

- `onMoveShouldSetPanResponderCapture` captured **any** sufficiently vertical
  move anywhere — including scrolls that started on the list near the right
  edge — stealing them from FlashList.
- Capture mapped progress from the finger's **absolute** `locationY` inside
  the track. Once the pointer moved outside the 44 dp strip (or beyond the
  track's bounds), the absolute mapping clamped to progress 1 — the snap to
  the end.
- The bubble was a child of the 44 dp-wide track (`right: 48`), so its width
  collapsed and the month text wrapped character-by-character. Its position
  also came from the coarse 5%-step percent state, so it jumped in steps.

## Expected behaviour

- Only a direct grab on the thumb fast-scrolls; all other touches keep normal
  list behaviour and never jump.
- A thumb drag tracks finger delta, wherever the finger goes; sliding the
  pointer to the centre switches to natural pan scrolling (swipe down =
  content follows the finger), and back to the rail restores fast mode —
  without jumps at either switch.
- The bubble is a readable horizontal pill anchored to the thumb.
