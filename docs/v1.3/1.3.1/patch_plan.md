# Patch plan — Gallery fast scrollbar rebuilt (1.3.1)

**Patch:** 1.3.1 · **versionCode:** 21

## Approach

Delete `FastScroller.tsx`, `fast-scroll.ts`, and their test, and rebuild from
scratch behind the same handle/prop interface (`onScrollEvent`,
`onContentSizeChange`, `onViewportLayout`; `scrollRef`, `items`, `minCount`)
so `GalleryScreen` and the folder screen need no changes.

New interaction model (pure math in `src/lib/fast-scroll.ts`, unit-tested):

1. **Grab decides the mode; absolute position is never mapped.** The strip is
   an overlay sibling above the list, so touches on it cannot fall through to
   the list (device QA of the first rebuild confirmed rail touches would
   otherwise die). A touch landing on the thumb (±14 dp slop) starts fast
   mode; a touch on the rail outside the thumb starts a locked natural-pan
   drag (1:1, never switches to fast, never jumps). Move-capture is disabled,
   ending the old move-stealing behaviour.
2. **Delta tracking.** Fast mode computes progress as
   `anchorProgress + dy / thumbTravel` from the grab point. Absolute pointer
   position is never mapped, so drifting outside the strip or past the track
   bounds cannot snap to either end; progress simply clamps at 0/1.
3. **Centre pan handover.** When the moving pointer crosses 150 dp from the
   right edge, the drag switches to pan mode: offset follows the finger 1:1
   (`anchorOffset − dy`, native-scroll direction). Crossing back within
   110 dp of the edge restores fast mode (hysteresis). Both switches re-anchor
   at the current progress/offset/dy, so there is no jump. The thumb renders
   white in pan mode, accent in fast mode.
4. **Bubble.** Rendered in a full-width `box-none` overlay (not inside the
   44 dp track) as a fixed-height horizontal pill with a caret, positioned by
   the same `Animated.Value` as the thumb (smooth, not 5%-stepped), centred
   on the thumb. Text is single-line.

Retained from the previous component: rAF-coalesced `scrollToOffset`, 5%-step
accessibility percent, month label from the nearest item, geometry bootstrap
(track height seeded from the viewport layout callback — the 1.3.0 deadlock
fix), `zIndex` overlay ordering.

## Verification

- Unit tests rebuilt for the new math: thumb span, offset→progress, item
  index, delta dragging with end clamps, pan-offset direction/clamps, and
  mode-switch hysteresis.
- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- Device QA on the Nord (capture temporarily OFF, restored ON after):
  rail-outside-thumb drag does not jump; thumb drag reaches the bottom;
  thumb grab moving to centre + swipe down pans naturally instead of
  snapping to the end; bubble readable horizontal pill mid-drag;
  rightmost-column tap still opens the viewer.
- Release: prebuild (no `--clean`), signed `arm64-v8a` build, atomic publish
  to the test server, live endpoint check, upgrade install verification.
