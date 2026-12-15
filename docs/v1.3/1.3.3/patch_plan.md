# Patch plan — Stop the scroller echoing offsets during normal scroll (1.3.3)

**Patch:** 1.3.3 · **versionCode:** 23

## Fix

In `FastScroller.applyProgress`, only write scroll offsets when the update
comes from a scrollbar hold (`fromDrag`). Native-scroll-driven updates now
only move the thumb (`progress.setValue`) and the coarse accessibility
percent — they never call `scrollToOffset`. Accessibility
increment/decrement still passes `fromDrag=true` and scrolls as before.

No API changes; `GalleryScreen`/folder screens untouched.

Also in this patch (added by request while 1.3.3 was in flight): the viewer
now prefetches the previous/next images (`expo-image` `Image.prefetch`,
respecting each neighbour's original/enhanced choice, de-duplicated), so
paging lands on already-decoded images.

## Verification

- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- Device measurement with the same slow 400 px swipe protocol as the
  baseline: month-header shift should now be ≈ finger travel.
- Fast-scroll regression: thumb drag to bottom and bubble still work;
  rightmost-column tap still opens the viewer.
- Release: prebuild (no `--clean`), build under `MemoryMax=10G` scope,
  atomic publish, live endpoint verification.
