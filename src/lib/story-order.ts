import type { VaultItem } from './types';

/**
 * Pure ordering logic for stories — no crypto/DB/runtime dependencies so it can
 * be unit-tested in isolation. `stories.ts` owns clustering + persistence and
 * re-exports these.
 *
 * A story is a cluster of visually similar images ordered into a flowing
 * sequence. Users can pin "reference" frames that anchor the narrative.
 *
 * Ordering model:
 *   1. `[ref_1, ...frames within ref_1's similarity range]`
 *   2. `[ref_2, ...frames within ref_2's similarity range]`
 *   3. `[...every remaining frame, in story-similarity order]`
 * The story never drops frames because of references — references only decide
 * grouping. Remaining frames stay available to be promoted to references or
 * reordered by hand.
 */

/** Default cosine similarity range for a reference frame (0.9 = very similar). */
export const PIN_SIMILARITY = 0.9;

/** Below this cosine similarity the chain re-seeds from the most central frame
 *  (prevents jarring jumps between visually unrelated shots). */
export const MIN_CHAIN_LINK = 0.3;

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/**
 * Central member via the centroid: the member closest to the mean vector is
 * the best single-query approximation of most-similar-to-everything-else, at
 * O(n·d) instead of mostCentral's O(n²) all-pairs scan. For 8000 members that
 * is ~10M vs ~41B dot-products — the difference between instant and a frozen
 * UI during the story build's ordering phase.
 */
function mostCentral(pool: Map<string, VaultItem>, vecs: Map<string, Float32Array>): string {
  const ids = [...pool.keys()];
  if (ids.length === 0) return '';
  let dim = 0;
  for (const id of ids) {
    const v = vecs.get(id);
    if (v) {
      dim = v.length;
      break;
    }
  }
  if (dim === 0) return ids[0];

  const centroid = new Float32Array(dim);
  let count = 0;
  for (const id of ids) {
    const v = vecs.get(id);
    if (!v) continue;
    for (let k = 0; k < dim; k++) centroid[k] += v[k];
    count++;
  }
  if (count === 0) return ids[0];
  let norm = 0;
  for (let k = 0; k < dim; k++) {
    centroid[k] /= count;
    norm += centroid[k] * centroid[k];
  }
  norm = Math.sqrt(norm) || 1;
  for (let k = 0; k < dim; k++) centroid[k] /= norm;

  let bestId = ids[0];
  let bestSim = -Infinity;
  for (const id of ids) {
    const v = vecs.get(id);
    if (!v) continue;
    let s = 0;
    for (let k = 0; k < dim; k++) s += centroid[k] * v[k];
    if (s > bestSim) {
      bestSim = s;
      bestId = id;
    }
  }
  return bestId;
}

function subMap(remaining: Set<string>, byId: Map<string, VaultItem>): Map<string, VaultItem> {
  const out = new Map<string, VaultItem>();
  for (const id of remaining) out.set(id, byId.get(id)!);
  return out;
}

/**
 * Greedy NN-chain over `pool`. When `startId` is given its vector seeds the
 * walk (the anchor itself is NOT emitted — callers place it separately);
 * otherwise the chain starts from the pool's most central frame. Whenever the
 * nearest unplaced frame is too dissimilar, the chain re-seeds from the most
 * central remaining frame so the sequence stays visually coherent.
 */
/**
 * Event-loop turn that does not depend on JS timers — setTimeout callbacks
 * hang while the Android activity is paused (RN 0.86 stall bug). setImmediate
 * is driven by the native module loop and survives backgrounding.
 */
function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/**
 * Greedy nearest-neighbor chain over a cluster, yielding periodically so very
 * large clusters (thousands of visually-similar frames) cannot freeze the UI
 * thread — the chain is O(n²) dot products.
 */
export async function chainOrder(
  pool: VaultItem[],
  startId: string | null,
  vecs: Map<string, Float32Array>
): Promise<VaultItem[]> {
  const byId = new Map(pool.map((m) => [m.id, m]));
  const remaining = new Set(pool.map((m) => m.id));
  const result: VaultItem[] = [];
  let lastVec = startId ? vecs.get(startId) : undefined;

  if (!lastVec && remaining.size > 0) {
    const seed = mostCentral(subMap(remaining, byId), vecs) || [...remaining][0];
    if (seed) {
      result.push(byId.get(seed)!);
      remaining.delete(seed);
      lastVec = vecs.get(seed) ?? lastVec;
    }
  }

  let scanned = 0;
  while (remaining.size > 0) {
    let bestId = '';
    let bestSim = -Infinity;
    if (lastVec) {
      for (const id of remaining) {
        const v = vecs.get(id);
        if (!v) continue;
        const s = dot(lastVec, v);
        if (s > bestSim) {
          bestSim = s;
          bestId = id;
        }
        // Yield mid-scan: this loop is O(n²) over the whole chain.
        if (++scanned % 1024 === 0) await yieldToUI();
      }
    }
    if (!bestId || bestSim < MIN_CHAIN_LINK) {
      bestId = mostCentral(subMap(remaining, byId), vecs) || [...remaining][0];
      if (!bestId) break;
    }
    result.push(byId.get(bestId)!);
    remaining.delete(bestId);
    lastVec = vecs.get(bestId) ?? lastVec;
  }
  return result;
}

/**
 * O(n log n) ordering for very large clusters: rank every frame by similarity
 * to the seed (most central frame, or the given reference) and sort. Less
 * "narrative walk" than the greedy chain, but it never blocks the UI thread.
 */
function anchorOrder(
  pool: VaultItem[],
  startId: string | null,
  vecs: Map<string, Float32Array>
): VaultItem[] {
  if (pool.length <= 1) return [...pool];
  const byId = new Map(pool.map((m) => [m.id, m]));
  const ids = new Set(pool.map((m) => m.id));
  const seedId = startId && byId.has(startId) ? startId : mostCentral(subMap(ids, byId), vecs) || pool[0].id;
  const sv = vecs.get(seedId);
  if (!sv) return [...pool];
  const scored = pool.map((m, i) => {
    const v = vecs.get(m.id);
    return { m, s: v ? dot(sv, v) : -Infinity, i };
  });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.map((x) => x.m);
}

/** The greedy chain is O(n²) — past this size, anchor-sort instead. */
const CHAIN_MAX = 600;

export interface OrderedStory {
  /** complete sequence: reference groups first, then the remaining frames */
  items: VaultItem[];
  /** indices in `items` where a new group begins: every reference group and the
   *  trailing "remaining" group. Used by the ribbon to draw separators. */
  groupStarts: number[];
}

/**
 * Order a cluster into a story sequence (see module docs).
 *
 * Every member is kept. Each reference frame opens a group containing the
 * frames within `pinSimilarity` of it (a frame near several references joins the
 * closest one). Frames near no reference form the trailing group, ordered by
 * the story's own similarity chain.
 */
export async function orderClusterWithGroups(
  members: VaultItem[],
  vecs: Map<string, Float32Array>,
  pins: string[],
  pinSimilarity: number = PIN_SIMILARITY
): Promise<OrderedStory> {
  const byId = new Map(members.map((m) => [m.id, m]));
  const validPins = pins.filter((p) => byId.has(p));

  // The pure story-similarity sequence — also the source order for the tail.
  // Large clusters use the O(n log n) anchor sort (the O(n²) chain would
  // block the JS thread for seconds on thousands of frames).
  const base =
    members.length > CHAIN_MAX
      ? anchorOrder(members, null, vecs)
      : await chainOrder(members, null, vecs);

  if (validPins.length === 0) {
    return { items: base, groupStarts: base.length > 0 ? [0] : [] };
  }

  // Each non-reference frame joins its nearest reference when it is inside that
  // reference's similarity range; otherwise it falls through to the tail.
  const pinSet = new Set(validPins);
  const claimed = new Set(validPins);
  const segments: VaultItem[][] = validPins.map((p) => [byId.get(p)!]);
  for (const m of members) {
    if (pinSet.has(m.id)) continue;
    const v = vecs.get(m.id);
    if (!v) continue;
    let target = -1;
    let bestSim = -Infinity;
    validPins.forEach((p, i) => {
      const pv = vecs.get(p);
      if (!pv) return;
      const s = dot(pv, v);
      if (s > bestSim) {
        bestSim = s;
        target = i;
      }
    });
    if (target >= 0 && bestSim >= pinSimilarity) {
      segments[target].push(m);
      claimed.add(m.id);
    }
  }

  const items: VaultItem[] = [];
  const groupStarts: number[] = [];
  for (let i = 0; i < validPins.length; i++) {
    const pinId = validPins[i];
    groupStarts.push(items.length);
    items.push(segments[i][0]);
    const rest = segments[i].slice(1);
    items.push(
      ...(rest.length > CHAIN_MAX
        ? anchorOrder(rest, pinId, vecs)
        : await chainOrder(rest, pinId, vecs))
    );
  }

  const tail = base.filter((m) => !claimed.has(m.id));
  if (tail.length > 0) {
    groupStarts.push(items.length);
    items.push(...tail);
  }

  return { items, groupStarts };
}

/** Items only; see {@link orderClusterWithGroups} for group boundaries. */
export async function orderCluster(
  members: VaultItem[],
  vecs: Map<string, Float32Array>,
  pins: string[],
  pinSimilarity: number = PIN_SIMILARITY
): Promise<VaultItem[]> {
  return (await orderClusterWithGroups(members, vecs, pins, pinSimilarity)).items;
}

/**
 * Union two stories' members and references for a merge: members are deduped
 * (A's frames first, then B's new ones); references keep their order (A's pins,
 * then B's new ones, all filtered to surviving members).
 */
export function planMergeMembers(
  membersA: VaultItem[],
  membersB: VaultItem[],
  pinsA: string[],
  pinsB: string[]
): { members: VaultItem[]; pins: string[] } {
  const byId = new Map<string, VaultItem>();
  for (const m of membersA) if (!byId.has(m.id)) byId.set(m.id, m);
  for (const m of membersB) if (!byId.has(m.id)) byId.set(m.id, m);

  const seen = new Set<string>();
  const pins: string[] = [];
  for (const p of [...pinsA, ...pinsB]) {
    if (seen.has(p) || !byId.has(p)) continue;
    seen.add(p);
    pins.push(p);
  }
  return { members: [...byId.values()], pins };
}

/**
 * Apply a saved/manual order to `base` **without changing group membership**.
 *
 * `base` (the algorithm output) defines each frame's reference group by
 * similarity — a frame similar to several references already sits in the group
 * of the one it is *most* similar to. This only reorders frames **within** their
 * own group (and within the trailing "remaining" group), and always keeps the
 * reference at the head of its group. That guarantees the conflict rule holds
 * after any manual reorder or rebuild, and the first reference is always first.
 *
 * With no references the whole story is a single group, so the order is applied
 * verbatim.
 *
 * `groupStarts` are indices into `base` (see {@link orderClusterWithGroups}).
 */
export function reorderWithinGroups(
  base: VaultItem[],
  groupStarts: number[],
  desiredIds: string[],
  pins: string[]
): VaultItem[] {
  if (desiredIds.length === 0) return base;
  const desired = new Map(desiredIds.map((id, i) => [id, i]));
  const rank = (item: VaultItem, fallback: number) =>
    desired.has(item.id) ? desired.get(item.id)! : desiredIds.length + fallback;
  const pinSet = new Set(pins);
  const bounds = groupStarts.length > 0 ? groupStarts : [0];
  const result: VaultItem[] = [];

  for (let g = 0; g < bounds.length; g++) {
    const start = bounds[g];
    const end = g + 1 < bounds.length ? bounds[g + 1] : base.length;
    const group = base.slice(start, end);
    const head = group[0];
    const forceHead = !!head && pinSet.has(head.id);

    const ranked = (forceHead ? group.slice(1) : group).map((it, i) => ({
      it,
      r: rank(it, i),
    }));
    ranked.sort((a, b) => a.r - b.r);

    if (forceHead && head) result.push(head);
    result.push(...ranked.map((x) => x.it));
  }

  return result;
}
