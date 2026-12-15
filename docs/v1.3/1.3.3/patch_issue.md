# Patch issue — Normal gallery scrolling damped to ~half speed (1.3.3)

**Patch:** 1.3.3 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.2, versionCode 22
**Plan:** [patch_plan.md](./patch_plan.md)

## Field report (user, on device, after 1.3.2)

Fast scroll is perfect, but normal scrolling is not smooth: a full-screen
swipe moves the list only about 50% of a screen.

## Measurement (Nord AC2001, 1.3.2 installed)

Slow 400 px upward swipe on the list (no fling), month-header bounds from
UIAutomator before/after:

- Before: `Dec 2026` at y 505–545
- After: `Dec 2026` at y 451–491

The list moved **54 px for 400 px of finger travel** (~14%). With faster
swipes the native momentum partially compensates, which matches the
reported "about half a screen per full swipe".

## Root cause

`FastScroller.applyProgress` unconditionally called
`queueScroll(clamped * maxOffset())`, including for progress updates driven
by native scroll events (`onScrollEvent` → `applyProgress(..., false)`).
Each scroll frame therefore wrote a `scrollToOffset` with the offset as of
the previous frame back into FlashList, fighting the user's drag and
cancelling momentum. The echo's value was nominally the current offset, but
by the time the rAF flush ran, native scrolling had already advanced past
it, so every flush pulled the list backwards.
