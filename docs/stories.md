# Stories — model & algorithm

A story is a cluster of visually similar images ordered into a flowing sequence.
Pure logic lives in [`src/lib/story-order.ts`](../src/lib/story-order.ts); clustering
and persistence in [`src/lib/stories.ts`](../src/lib/stories.ts).

## Clustering

`buildStories(threshold, pinSimilarity)`:

1. Load all image rows with embeddings (capped at `MAX_CLUSTER_INPUT = 1000`, newest first).
2. Union-find: two images join the same cluster when cosine similarity ≥ `threshold`.
   (Cosine = dot product — embeddings are L2-normalized.)
3. Keep clusters with ≥ 2 members.
4. `key = sha1(sorted member ids).slice(0,16)` — stable for a fixed member set.

## Ordering

```ts
orderClusterWithGroups(members, vecs, pins, pinSimilarity)
  → { items: VaultItem[], groupStarts: number[] }
```

```
base  = chainOrder(members, start=null)          // pure similarity order
pins  = pins present in the cluster (in pinned order)

if no pins:  return { items: base, groupStarts: [0] }

pool  = frames with dot(pin, frame) ≥ pinSimilarity for some pin   // pins always kept
assign each non-pin pool frame to its NEAREST pin (argmax dot) when that dot ≥ pinSimilarity
                                                                    // others → tail

items = [ pin₁, …chain(segment₁) ] [ pin₂, …chain(segment₂) ] …  +  [ tail in base order ]
groupStarts = index of each pin + index where the tail begins
```

- **A frame similar to several references joins the one it is *most* similar to.**
- **A reference always heads its group**, so `ref₁` is always `items[0]`.
- The **tail** (frames near no reference) is not dropped — it keeps the story's own
  similarity order and stays freely reorderable / re-referenceable.

### `chainOrder`
Greedy nearest-neighbour walk. Starts from `startId`'s vector (or the most central
frame when `startId` is null). When the nearest remaining frame is below
`MIN_CHAIN_LINK = 0.3`, it re-seeds from the most central remaining frame so the
sequence stays coherent instead of jumping between unrelated shots.

### `mostCentral`
Frame with the highest average dot product to the rest of the pool — used as the
default chain seed and for re-seeding.

## Manual order & reference precedence

`reorderWithinGroups(base, groupStarts, desiredIds, pins)`:
- Reorders frames **within** each group (and within the tail); never moves a frame
  into another reference's group.
- Forces the reference at the head of its group.
- With no references the whole story is one group → the desired order applies verbatim.

`applySavedOrder`-style overlay (`buildStories`): the saved order may only reshuffle
within groups, so grouping always survives a rebuild. When the member set changed,
the saved order is found by **overlap** (`getSavedStoryOrderByOverlap`) and the
surviving frames keep their relative order.

## Caching & when it builds

`useStoriesStore.rebuild(threshold, pinSimilarity, dataVersion, force?)`:
- `key = ${dataVersion}|${threshold}|${pinSimilarity}`.
- Skips entirely when `builtKey === key` (cache hit).
- Coalesces bursts (only the latest queued request runs).
- The **Stories screen rebuilds only when focused** (`useFocusEffect`), so moving
  the sliders does **not** rebuild; the new settings apply the next time you open
  Stories. The refresh button forces a build.

## Persistence

| Table | Key | Contents |
|---|---|---|
| `story_pins` | story key | ordered reference frame ids (`pos`) |
| `story_orders` | story key | manual order (JSON array of item ids) |
| `story_merges` | item id | merge group (`group_id` = merged story key) — clustering unions clusters that share a group, so merges survive rebuilds and threshold changes |

## Video encoding

`encoder.ts`:
- Cache key = `sha1(ordered item ids | fps | fit | WxH | v1)` — order-aware, so a
  reorder produces a new file.
- Output is fixed **1080×1920** portrait; `outFps = fps ≤ 30 ? 30 : 60`;
  each image is held `round(outFps / fps)` frames.
- Builds are deduped by key (the player and the export sheet share one encode).
- Native `StoryEncoder.encodeStoryAsync({ frames, width, height, fps, fit, key, outPath })`
  (MediaCodec H.264 + EGL) writes `cache/stories/<key>.mp4`.

The player uses **staged** changes: reorder/pin/swap only rewrites the timeline;
the encode runs on first open (cache) or when the user presses **Rebuild**.

## Merging stories

`mergeStories(a, b, vecs, pinSimilarity)` (`src/lib/story-merge.ts`):
1. `planMergeMembers` — union of both member sets (A first) + both reference sets
   (A's first, filtered to survivors).
2. `orderClusterWithGroups` — re-groups the combined cluster around the
   references; the tail keeps the similarity order.
3. `setMergeGroup` — persists every member into one merge group (folding in any
   prior groups transitively, so re-merging never splits an earlier merge).
4. Pins + order are saved under the merged key; the two source stories'
   pin/order rows are deleted.

On every rebuild, `buildStories` unions any clusters whose members share a merge
group, so the combined story stays one story regardless of the threshold.
