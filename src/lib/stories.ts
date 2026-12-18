import QuickCrypto from 'react-native-quick-crypto';
import { Buffer } from 'buffer';
import {
  getDb,
  getStoryPins,
  getSavedStoryOrder,
  getSavedStoryOrderByOverlap,
  getMergeRows,
  saveStoryOrder,
  setStoryPins,
} from './db';
import {
  PIN_SIMILARITY,
  orderClusterWithGroups,
  reorderWithinGroups,
} from './story-order';
import {
  PENDING_CAP,
  toCachedStory,
  type CachedStory,
} from './story-cache';
import { updateKeepAlive, withKeepAlive } from './background-keepalive';
import {
  capByMemory,
  getMemorySnapshot,
  waitForMemoryHeadroom,
} from './memory-limiter';
import type { Story, VaultItem } from './types';

export type { Story };
export {
  PIN_SIMILARITY,
  orderCluster,
  orderClusterWithGroups,
  reorderWithinGroups,
} from './story-order';

/**
 * Smart story grouping.
 *
 * Clusters images by embedding similarity (union-find over pairs whose cosine
 * similarity >= threshold), then orders each cluster as a "story": a greedy
 * nearest-neighbor chain that starts from the most representative image (or the
 * user's pinned reference frames) and walks to visually adjacent shots — a
 * natural narrative progression. Embeddings holistically encode color,
 * subjects, objects, texture and style, so clusters read as scenes/moments.
 */

/**
 * Clustering scale guards.
 *
 * The old implementation capped pairwise union-find at 1000 items (O(n²));
 * with the full library indexed that silently excluded everything beyond the
 * newest 1000 images. We now cluster ALL indexed images with a pivot-bucketed
 * pass: items are assigned to their most-similar pivot (n·P dots), unioned
 * within buckets (Σnᵢ², small by construction), then bridged across buckets
 * via pivot↔item comparisons — near-linear in practice, with the same
 * threshold semantics.
 */
const HARD_INPUT_CAP = 12000; // memory guard: n·1280·4B ≈ 61MB of flat f32
/** At or below this many images, cluster with exact all-pairs instead of
 * the bucket/pivot approximation (which can miss pairs whose buckets'
 * pivots are dissimilar). 600² / 2 pairs × 1280 dims stays interactive. */
const EXACT_PAIR_LIMIT = 600;
const BUCKET_TARGET = 192; // approx items per pivot bucket

export function storyKeyOf(memberIds: string[]): string {
  const hash = QuickCrypto.createHash('sha1');
  hash.update(Buffer.from([...memberIds].sort().join(',')));
  return hash.digest('hex').slice(0, 16);
}

/** Universe digest: identical for identical sets of embedded image ids. */
export function storyUniverseDigest(ids: string[]): string {
  const hash = QuickCrypto.createHash('sha1');
  hash.update(Buffer.from([...ids].sort().join(',')));
  return hash.digest('hex');
}

class UnionFind {
  parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

/**
 * One event-loop turn between clustering chunks. setImmediate survives the
 * Android paused-timer window (RN 0.86 stall bug) where setTimeout callbacks
 * hang — the same reason the import pipeline uses it.
 */
function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

const ITEM_COLS =
  'id, type, name, file_path, thumb_path, mime, ext, size, width, height, duration_ms, date_taken, date_added, content_hash, folder_id, meta_json';

/** Cluster all embedded images into stories.
 *  threshold: cosine sim cut-off for grouping.
 *  pinSimilarity: cosine sim cut-off for keeping frames around pinned references. */
export interface BuildProgress {
  /** 0..1 over the whole build */
  pct: number;
  label: string;
}

const ORDER_START = 0.55;
const ORDER_SPAN = 0.45;

/** Full build output: UI stories plus the ids-only cache representation. */
export interface StoryBuildResult {
  stories: Story[];
  cached: CachedStory[];
  /** Embedded singles that did not reach a story (newest first, capped). */
  pending: string[];
}

export async function buildStoriesWithCache(
  threshold: number,
  pinSimilarity: number = PIN_SIMILARITY,
  onProgress?: (p: BuildProgress) => void
): Promise<StoryBuildResult> {
  // Clustering thousands of vectors takes minutes with the screen off —
  // hold the foreground service for the whole build.
  return withKeepAlive('story-build', { label: 'Building stories…' }, () =>
    buildStoriesInner(threshold, pinSimilarity, (p) => {
      updateKeepAlive('story-build', { label: p.label, progress: p.pct });
      onProgress?.(p);
    })
  );
}

async function buildStoriesInner(
  threshold: number,
  pinSimilarity: number = PIN_SIMILARITY,
  onProgress?: (p: BuildProgress) => void
): Promise<StoryBuildResult> {
  // Throttled reporter: ≥0.5% movement or a label change triggers a callback.
  let lastPct = -1;
  let lastLabel = '';
  const report = (pct: number, label: string) => {
    if (!onProgress) return;
    const p = Math.min(1, Math.max(0, pct));
    if (Math.abs(p - lastPct) >= 0.004 || label !== lastLabel) {
      lastPct = p;
      lastLabel = label;
      onProgress({ pct: p, label });
    }
  };
  const db = await getDb();
  // Single query: metadata + embedding BLOBs together (a second full scan of
  // the 40MB+ of blobs doubled the silent load time).
  report(0.01, 'Loading library…');
  // Memory limiter: don't materialize thousands of embedding BLOBs + the
  // flat f32 store on a pressured/low-RAM device — cap the working set to
  // what the device can hold (and bound the SQL load itself, not just the
  // slice after it). ~12 KB/item covers the retained BLOB copy + flat copy.
  await waitForMemoryHeadroom('story-build');
  const memSnap = await getMemorySnapshot();
  const inputCap = capByMemory(memSnap.totalBytes, 12 * 1024, HARD_INPUT_CAP);
  const loaded = await db.getAllAsync<VaultItem & { embedding: Uint8Array }>(
    `SELECT ${ITEM_COLS}, embedding FROM items WHERE type = 'image' AND embedding IS NOT NULL
     ORDER BY date_added DESC LIMIT ${inputCap}`
  );
  if (loaded.length < 2) return { stories: [], cached: [], pending: [] };

  const n = Math.min(loaded.length, inputCap);
  const used = loaded.slice(0, n);
  const rowById = new Map(loaded.map((r) => [r.id, r]));
  const dim = rowById.get(used[0].id)?.embedding
    ? rowById.get(used[0].id)!.embedding.byteLength / 4
    : 0;
  if (dim === 0) return { stories: [], cached: [], pending: [] };

  // One contiguous f32 store for all vectors; `vecs` holds zero-copy views
  // into it (used by the per-cluster ordering step below). Chunked + yielding:
  // ~40MB of buffer copies would otherwise block the thread here.
  const flat = new Float32Array(n * dim);
  const vecs = new Map<string, Float32Array>();
  for (let i = 0; i < n; i++) {
    const row = rowById.get(used[i].id);
    if (row?.embedding) {
      flat.set(
        new Float32Array(
          row.embedding.buffer.slice(
            row.embedding.byteOffset,
            row.embedding.byteOffset + row.embedding.byteLength
          )
        ),
        i * dim
      );
      vecs.set(row.id, new Float32Array(flat.buffer, i * dim * 4, dim));
    }
    if (i % 256 === 0) {
      report(0.05 + 0.2 * (i / n), 'Preparing vectors');
      await yieldToUI();
    }
  }
  report(0.25, 'Preparing vectors');

  // ---- scalable union-find over ALL n items ----
  const uf = new UnionFind(n);
  const dotIdx = (a: number, b: number): number => {
    const ao = a * dim;
    const bo = b * dim;
    let s = 0;
    for (let k = 0; k < dim; k++) s += flat[ao + k] * flat[bo + k];
    return s;
  };

  if (n <= EXACT_PAIR_LIMIT) {
    report(0.25, 'Grouping images');
    const totalPairs = Math.max(1, (n * (n - 1)) / 2);
    let checked = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (uf.find(i) !== uf.find(j) && dotIdx(i, j) >= threshold) uf.union(i, j);
        if (++checked % 8192 === 0) {
          report(0.25 + 0.3 * (checked / totalPairs), 'Grouping images');
          await yieldToUI();
        }
      }
    }
    report(ORDER_START, 'Ordering stories');
  } else {
    const P = Math.min(128, Math.max(8, Math.ceil(n / BUCKET_TARGET)));
    const pivots: number[] = [];
    for (let p = 0; p < P; p++) pivots.push(Math.floor((p * n) / P));

    // 1. Assign every item to its most-similar pivot bucket. (0 → 25%)
    const bucketOf = new Int32Array(n);
    const bucketLists: number[][] = Array.from({ length: P }, () => []);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestDot = -2;
      for (let p = 0; p < P; p++) {
        const d = dotIdx(i, pivots[p]);
        if (d > bestDot) {
          bestDot = d;
          best = p;
        }
      }
      bucketOf[i] = best;
      bucketLists[best].push(i);
      if (i % 512 === 0) {
        report((i / n) * 0.25, 'Grouping images');
        await yieldToUI();
      }
    }
    report(0.25, 'Grouping images');

    // 2. Union-find within buckets — time-sliced: a visually-tight test set can
    // funnel ALL items into one bucket, so yields must happen inside the pair
    // loop (not just between buckets) or the UI thread freezes for minutes.
    const BUCKET_MAX = 256;
    const allBuckets: number[][] = [];
    const allPivots: number[] = [...pivots];
    const splitStack: { idxs: number[]; depth: number }[] = bucketLists.map((l) => ({
      idxs: l,
      depth: 0,
    }));
    report(0.28, 'Grouping images');
    while (splitStack.length > 0) {
      const { idxs, depth } = splitStack.pop()!;
      if (idxs.length <= BUCKET_MAX || depth >= 3) {
        if (idxs.length > 0) allBuckets.push(idxs);
        continue;
      }
      // Split an oversized bucket with local sub-pivots (sampled from itself).
      const subCount = Math.ceil(idxs.length / BUCKET_MAX);
      const subPivots: number[] = [];
      for (let s = 0; s < subCount; s++) subPivots.push(idxs[Math.floor((s * idxs.length) / subCount)]);
      const subLists: number[][] = Array.from({ length: subCount }, () => []);
      for (const i of idxs) {
        let best = 0;
        let bestDot = -2;
        for (let s = 0; s < subCount; s++) {
          const d = dotIdx(i, subPivots[s]);
          if (d > bestDot) {
            bestDot = d;
            best = s;
          }
        }
        subLists[best].push(i);
      }
      for (let s = 0; s < subCount; s++) {
        allPivots.push(subPivots[s]); // leaf pivots participate in bridging
        splitStack.push({ idxs: subLists[s], depth: depth + 1 });
      }
      await yieldToUI();
    }

    // 2b. Within-bucket pairs. (30% → 45%)
    const estPairs = Math.max(
      1,
      allBuckets.reduce((s, l) => s + (l.length * (l.length - 1)) / 2, 0)
    );
    let pairChecks = 0;
    for (const list of allBuckets) {
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          pairChecks++;
          const i = list[a];
          const j = list[b];
          if (uf.find(i) === uf.find(j)) continue;
          if (dotIdx(i, j) >= threshold) uf.union(i, j);
          if (pairChecks % 8192 === 0) {
            report(0.3 + 0.15 * (pairChecks / estPairs), 'Grouping images');
            await yieldToUI();
          }
        }
      }
      await yieldToUI();
    }
    report(0.45, 'Grouping images');

    // 3. Bridge buckets: similar pivots merge their buckets, and every item is
    // compared against foreign pivots so clusters reach across bucket borders.
    // (45% → 55%)
    for (let p = 0; p < allPivots.length; p++) {
      for (let q = p + 1; q < allPivots.length; q++) {
        if (dotIdx(allPivots[p], allPivots[q]) >= threshold) uf.union(allPivots[p], allPivots[q]);
      }
    }
    for (let i = 0; i < n; i++) {
      for (const j of allPivots) {
        if (i === j) continue;
        if (uf.find(i) === uf.find(j)) continue;
        if (dotIdx(i, j) >= threshold) uf.union(i, j);
      }
      if (i % 512 === 0) {
        report(0.45 + 0.1 * (i / n), 'Grouping images');
        await yieldToUI();
      }
    }
    report(ORDER_START, 'Ordering stories');
  }

  // Collect clusters with >= 2 members
  const clusters = new Map<number, VaultItem[]>();
  for (let i = 0; i < n; i++) {
    const root = uf.find(i);
    const list = clusters.get(root) ?? [];
    list.push(used[i]);
    clusters.set(root, list);
  }

  // User merges: clusters whose members share a merge group are forced into one
  // story, regardless of the similarity threshold. Prior merges are folded in
  // transitively (a union over clusters per group id).
  let groups: VaultItem[][] = [...clusters.values()];
  const mergeRows = await getMergeRows();
  if (mergeRows.length > 0) {
    const itemCluster = new Map<string, number>();
    groups.forEach((members, idx) => members.forEach((m) => itemCluster.set(m.id, idx)));
    const parent = groups.map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const byGroup = new Map<string, number>();
    for (const row of mergeRows) {
      const idx = itemCluster.get(row.item_id);
      if (idx === undefined) continue;
      const prev = byGroup.get(row.group_id);
      if (prev === undefined) byGroup.set(row.group_id, idx);
      else if (prev !== idx) parent[find(prev)] = find(idx);
    }
    const merged = new Map<number, VaultItem[]>();
    groups.forEach((members, idx) => {
      const root = find(idx);
      const list = merged.get(root) ?? [];
      list.push(...members);
      merged.set(root, list);
    });
    groups = [...merged.values()];
  }

  const stories: Story[] = [];
  const cached: CachedStory[] = [];
  let index = 1;
  const storyGroups = [...groups].sort((a, b) => b.length - a.length).filter((g) => g.length >= 2);
  const orderTotal = storyGroups.reduce((s, g) => s + g.length, 0) || 1;
  let orderDone = 0;
  for (const members of storyGroups) {
    const memberIds = members.map((m) => m.id);
    const key = storyKeyOf(memberIds);
    const inMembers = (p: string) => members.some((m) => m.id === p);

    // The exact key wins. When membership changed, the old key is orphaned: find
    // the best-overlapping saved order and adopt BOTH the order and that same
    // generation's pins from it (so references survive imports/deletes).
    let pins = (await getStoryPins(key)).filter(inMembers);
    let savedIds = await getSavedStoryOrder(key);
    let adoptedFrom: string | null = null;
    if (!savedIds) {
      const match = await getSavedStoryOrderByOverlap(memberIds);
      if (match) {
        savedIds = match.ids;
        if (pins.length === 0) pins = (await getStoryPins(match.key)).filter(inMembers);
        if (match.key !== key) adoptedFrom = match.key;
      }
    }

    // Groups (and their reference heads) always come from the algorithm; a saved
    // manual order may only reorder frames *within* their group, so references
    // keep precedence over the frames they anchor.
    const { items: ordered, groupStarts } = await orderClusterWithGroups(
      members,
      vecs,
      pins,
      pinSimilarity
    );
    await yieldToUI();
    // Similarity decides each frame's reference group (a frame similar to two
    // references is in the group of the one it matches most). The saved manual
    // order may only reshuffle frames *within* their group, so that grouping is
    // never broken by a reorder or a rebuild.
    const items = savedIds ? reorderWithinGroups(ordered, groupStarts, savedIds, pins) : ordered;

    const story: Story = { key, title: `Story ${index}`, members, items, groupStarts, pins };
    // Membership changed, so the recovered order/pins lived under an old key.
    // Re-key them before pruneStoryRows() deletes that generation; otherwise a
    // later full rebuild would have no overlap row left to recover from.
    if (adoptedFrom) {
      await setStoryPins(key, pins);
      await saveStoryOrder(key, items.map((i) => i.id));
    }
    stories.push(story);
    cached.push(toCachedStory(story, undefined, vecs));
    index++;
    orderDone += members.length;
    report(ORDER_START + ORDER_SPAN * (orderDone / orderTotal), 'Ordering stories');
  }
  report(1, 'Ordering stories');

  // Singles (clusters of one) are not shown as stories but stay in the cache so
  // a later import similar to one of them can form a story without a rebuild.
  const inStory = new Set<string>();
  for (const s of stories) for (const m of s.members) inStory.add(m.id);
  const pending = used
    .filter((i) => !inStory.has(i.id))
    .sort((a, b) => b.date_added - a.date_added)
    .slice(0, PENDING_CAP)
    .map((i) => i.id);

  return { stories, cached, pending };
}
