import QuickCrypto from 'react-native-quick-crypto';
import { Buffer } from 'buffer';
import {
  getDb,
  getImageEmbeddings,
  getStoryPins,
  getSavedStoryOrder,
  getSavedStoryOrderByOverlap,
  getMergeRows,
} from './db';
import {
  PIN_SIMILARITY,
  dot,
  orderClusterWithGroups,
  reorderWithinGroups,
} from './story-order';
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

const MAX_CLUSTER_INPUT = 1000; // pairwise O(n²) guard — optimize with ANN later

export function storyKeyOf(memberIds: string[]): string {
  const hash = QuickCrypto.createHash('sha1');
  hash.update(Buffer.from([...memberIds].sort().join(',')));
  return hash.digest('hex').slice(0, 16);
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

const ITEM_COLS =
  'id, type, name, file_path, thumb_path, mime, ext, size, width, height, duration_ms, date_taken, date_added, content_hash, folder_id, meta_json';

/** Cluster all embedded images into stories.
 *  threshold: cosine sim cut-off for grouping.
 *  pinSimilarity: cosine sim cut-off for keeping frames around pinned references. */
export async function buildStories(
  threshold: number,
  pinSimilarity: number = PIN_SIMILARITY
): Promise<Story[]> {
  const db = await getDb();
  const items = await db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLS} FROM items WHERE type = 'image' AND embedding IS NOT NULL
     ORDER BY date_added DESC`
  );
  if (items.length < 2) return [];

  const n = Math.min(items.length, MAX_CLUSTER_INPUT);
  const used = items.slice(0, n);
  const rows = await getImageEmbeddings();
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const vecs = new Map<string, Float32Array>();
  for (let i = 0; i < n; i++) {
    const row = rowById.get(used[i].id);
    if (!row?.embedding) continue;
    vecs.set(
      used[i].id,
      new Float32Array(
        row.embedding.buffer.slice(
          row.embedding.byteOffset,
          row.embedding.byteOffset + row.embedding.byteLength
        )
      )
    );
  }

  // Pairwise union-find (chunked, yielding so the UI stays alive)
  const uf = new UnionFind(n);
  for (let i = 0; i < n; i++) {
    const vi = vecs.get(used[i].id)!;
    for (let j = i + 1; j < n; j++) {
      if (uf.find(i) === uf.find(j)) continue;
      if (dot(vi, vecs.get(used[j].id)!) >= threshold) uf.union(i, j);
    }
    if (i % 64 === 0) await new Promise((r) => setTimeout(r, 0));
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
  let index = 1;
  for (const members of [...groups].sort((a, b) => b.length - a.length)) {
    if (members.length < 2) continue;
    const memberIds = members.map((m) => m.id);
    const key = storyKeyOf(memberIds);
    const inMembers = (p: string) => members.some((m) => m.id === p);

    // The exact key wins. When membership changed, the old key is orphaned: find
    // the best-overlapping saved order and adopt BOTH the order and that same
    // generation's pins from it (so references survive imports/deletes).
    let pins = (await getStoryPins(key)).filter(inMembers);
    let savedIds = await getSavedStoryOrder(key);
    if (!savedIds) {
      const match = await getSavedStoryOrderByOverlap(memberIds);
      if (match) {
        savedIds = match.ids;
        if (pins.length === 0) pins = (await getStoryPins(match.key)).filter(inMembers);
      }
    }

    // Groups (and their reference heads) always come from the algorithm; a saved
    // manual order may only reorder frames *within* their group, so references
    // keep precedence over the frames they anchor.
    const { items: ordered, groupStarts } = orderClusterWithGroups(members, vecs, pins, pinSimilarity);
    // Similarity decides each frame's reference group (a frame similar to two
    // references is in the group of the one it matches most). The saved manual
    // order may only reshuffle frames *within* their group, so that grouping is
    // never broken by a reorder or a rebuild.
    const items = savedIds ? reorderWithinGroups(ordered, groupStarts, savedIds, pins) : ordered;

    stories.push({ key, title: `Story ${index}`, members, items, groupStarts, pins });
    index++;
  }
  return stories;
}
