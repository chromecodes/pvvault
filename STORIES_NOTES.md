> **Superseded** — this was the original design brief. The implemented Stories
> model lives in `src/lib/story-order.ts` (reference groups + `[ref … matches]`
> segments, cached builds). Kept for historical context.

# Stories Feature — Bug Notes & Vision

## Vision

Build a **video story** from a cluster of visually similar images. The story is
a sequence of images that flows naturally from one frame to the next, ordered
by visual similarity (embedding cosine distance). The user can guide the
narrative by selecting **main frames** (reference/pin frames) that act as
anchor points — the story re-orders around them.

### Core Concept

```
Cluster (from AI grouping)          Story (user-guided sequence)
┌─────────────────────┐            ┌──────────────────────────────┐
│ img_A  img_B  img_C │  order by  │ [main_frame] → closest → ... │
│ img_D  img_E  img_F │  similarity│ flowing narrative sequence   │
└─────────────────────┘            └──────────────────────────────┘
```

- **Main frames (pins)** are anchor images the user selects. They have
  **precedence**: the story re-orders to put them first, and only images
  with ≥ threshold similarity to any pin are included (filters noise).
- **Threshold** (default 0.9, adjustable in Settings) controls how tight
  the story is around the reference.
- **Timeline ribbon** at the bottom shows every frame in order — the user
  can drag to reorder, tap to seek, and pin frames as references.
- **The video re-encodes automatically** whenever the order or settings change.

---

## Current Implementation (what exists)

| Component | File | Status |
|---|---|---|
| Clustering (union-find on embeddings) | `src/lib/stories.ts` | ✅ Working |
| NN-chain ordering (pinned first, then similarity walk) | `src/lib/stories.ts` | ✅ Working |
| Pin similarity filter (≥ 0.9 to any pin) | `src/lib/stories.ts` | ✅ Working |
| Saved manual orders (DB v6 `story_orders`) | `src/lib/db.ts` | ✅ Working |
| Stories tab (grid of story cards) | `src/app/(tabs)/stories.tsx` | ✅ Working |
| Story player (native MP4 playback) | `src/app/story/[key].tsx` | ⚠️ Partial |
| Timeline ribbon (drag reorder + pin mode) | `src/components/TimelineRibbon.tsx` | ⚠️ Partial |
| Auto-re-encode on order/settings change | `src/app/story/[key].tsx` | ✅ Working |
| Native encoder (MediaCodec H.264 + EGL) | `modules/story-encoder/` | ✅ Working |
| Pin similarity threshold configurable in Settings | `src/lib/store.ts` | ✅ Working |

---

## Known Bugs (not working properly)

### BUG-1: Pinned frame not moving to position 0
**Severity**: High
**What happens**: After pinning a frame as reference, the story re-orders but
the pinned frame may not appear at index 0 in the timeline ribbon.
**Root cause**: `orderCluster` places pins first, but `swapTo` in the ribbon
may have already mutated `curOrderRef` with a different order. The
`orderCluster` output is then applied on top of the mutated order, causing a
mismatch.
**Fix needed**: Ensure `orderCluster` is called with the ORIGINAL committed
order (not the in-drag mutated order), and that the result is applied
atomically to both the store and the ribbon's internal state.

### BUG-2: Multiple pins — sequence between pins not well defined
**Severity**: Medium
**What happens**: With multiple pins, the NN-chain starts from the LAST pin.
Images between pin_1 and pin_2 may not be ordered relative to both pins.
**Fix needed**: After placing all pins, do NN-chain in segments: from pin_1
to pin_2, then from pin_2 to pin_3, etc. Each segment only considers
unplaced images.

### BUG-3: Ribbon thumbs not syncing with story reorder
**Severity**: High
**What happens**: After `handlePinToggle` reorders the story (via
`orderCluster`), the TimelineRibbon may still show the old order because its
internal rendering derives from `story.items` (the prop) — but React may not
re-render if the object reference didn't change enough.
**Fix needed**: The TimelineRibbon should derive its render list from
`story.items` directly (no internal order state), and use `key={item.id}`
for React reconciliation. The drag-reorder should update the story store
(not local state).

### BUG-4: Video doesn't auto-rebuild after pin reorder
**Severity**: High
**What happens**: After the story order changes (pin/reorder), the video
should re-encode automatically. The `wantKey` (order-aware hash) changes,
triggering the auto-build effect. But if `built.key` still matches the OLD
`wantKey`, the effect might not fire.
**Fix needed**: Ensure `wantKey` is computed from the CURRENT `story.items`
order, and that `built.key` comparison is against the LATEST `wantKey`.

### BUG-5: Seek after pin reorder points to wrong frame
**Severity**: Medium
**What happens**: After reordering, the video's frame-to-time mapping
changes. The timeline ribbon's `currentIndex` (derived from playback
position) may point to the wrong thumb.
**Fix needed**: The frame-to-time mapping should use the CURRENT ordered
list, not the one from before the reorder.

### BUG-6: Stories tab re-cluster wipes manual reorder on dataVersion bump
**Severity**: High
**What happens**: When `dataVersion` bumps (from any vault change), the
Stories tab's `rebuild` effect fires, calling `buildStories` which
re-clusters. The saved manual order is applied, BUT if the cluster
membership changed (e.g., new images imported), the saved order key no
longer matches and the manual order is lost.
**Fix needed**: When cluster membership changes, try to preserve the
relative order of surviving items from the previous manual order.

---

## Feature Gaps (not yet implemented)

### GAP-1: Adjustable similarity threshold for pin filtering
The pin similarity filter uses a hardcoded 0.9. This should be adjustable
in Settings (like the clustering threshold).

### GAP-2: Pin precedence in timeline ribbon
The timeline ribbon should visually distinguish pinned frames (already has
violet border) and allow drag-reordering that respects pin precedence
(pinned frames can't be dragged past non-pinned frames without unpinning).

### GAP-3: Story player should seek to the pinned frame after reorder
After reordering (pin or manual), the player should seek to the first
frame (or the pinned frame) so the user sees the result immediately.

### GAP-4: Multiple pins should create story segments
With multiple pins, the story should be divided into segments:
`[pin_1 ... pin_2)`, `[pin_2 ... pin_3)`, etc. Each segment is ordered by
NN-chain from its starting pin. This gives the user fine-grained control
over the narrative structure.

### GAP-5: Undo for reorder/pin operations
No undo mechanism. The user can't revert a bad reorder or accidental pin.

---

## Implementation Priority

1. **BUG-1 + BUG-3 + BUG-4** (pin reorder propagation) — these are the same
   root cause: the reorder result isn't propagating to the UI and video.
   Fix by making the story store the single source of truth and having all
   components derive from it.

2. **BUG-5 (frame-to-time mapping after reorder)** — fix by recomputing the
   mapping whenever the story order changes.

3. **BUG-2 + GAP-4 (multi-pin segments)** — implement segment-based ordering.

4. **GAP-1 (adjustable pin threshold)** — add to Settings.

5. **BUG-6 (preserve order across cluster changes)** — use a "relative
   order preservation" algorithm when cluster membership changes.

6. **GAP-2 (pin precedence in drag)** — constrain drag-reorder to respect
   pin boundaries.

7. **GAP-5 (undo)** — add an undo stack for story operations.
