# Patch plan — Scrollbar hold stays in fast mode (1.3.2)

**Patch:** 1.3.2 · **versionCode:** 22

## Approach

Remove the 1.3.1 mode machinery (`FastScrollMode`, pointer-position mode
switching, pan offset mapping, grab-mode detection, width tracking) from
`fast-scroll.ts` and `FastScroller.tsx`. One mode remains:

- Any hold on the scrollbar strip captures and anchors progress at the
  current position.
- Moves apply `anchorProgress + dy / thumbTravel` (clamped) for the whole
  hold, regardless of pointer position. Release ends fast mode.
- Bubble, coalesced scrolling, accessibility actions, thumb geometry, and
  the 1.3.0 bootstrap fix are unchanged from 1.3.1.

## Verification

- Rebuilt unit suite: geometry/index unchanged; delta-drag cases cover
  long centre-ending strokes, end clamping, and rail-grab anchoring.
- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
- Device QA (Nord): thumb grab ending over the centre settles at the
  fast-only proportion (not pan-restricted, not snapped); rail grab anchors
  without jumping; thumb drag up from mid-list fast-scrolls back; bubble
  mid-drag; rightmost-column tap still opens the viewer; capture restored ON.
- Release: prebuild (no `--clean`), build under `MemoryMax=10G` scope,
  atomic publish, live endpoint verification.
