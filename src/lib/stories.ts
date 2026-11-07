import QuickCrypto from 'react-native-quick-crypto';
import { Buffer } from 'buffer';
import { getDb, getImageEmbeddings, getStoryPins, getSavedStoryOrder } from './db';
import type { Story, VaultItem } from './types';

export type { Story };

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

function storyKeyOf(memberIds: string[]): string {
  const hash = QuickCrypto.createHash('sha1');
  hash.update(Buffer.from([...memberIds].sort().join(',')));
  return hash.digest('hex').slice(0, 16);
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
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

/** Most "central" member: highest average similarity to the rest of the pool. */
function mostCentral(
  pool: Map<string, VaultItem>,
  vecs: Map<string, Float32Array>
): string {
  let bestId = '';
  let bestScore = -Infinity;
  const ids = [...pool.keys()];
  for (const a of ids) {
    const va = vecs.get(a)!;
    let sum = 0;
    for (const b of ids) {
      if (b === a) continue;
      sum += dot(va, vecs.get(b)!);
    }
    const score = sum / Math.max(1, ids.length - 1);
    if (score > bestScore) {
      bestScore = score;
      bestId = a;
    }
  }
  return bestId;
}

/** Greedy NN-chain: pins first (in order), then walk to the closest unplaced image. */
export function orderCluster(
  members: VaultItem[],
  vecs: Map<string, Float32Array>,
  pins: string[]
): VaultItem[] {
  const remaining = new Map(members.map((m) => [m.id, m]));
  const result: VaultItem[] = [];
  const place = (id: string | undefined) => {
    if (!id) return;
    const m = remaining.get(id);
    if (!m) return;
    result.push(m);
    remaining.delete(id);
  };

  for (const p of pins) place(p);
  if (result.length === 0) place(mostCentral(remaining, vecs));

  while (remaining.size > 0) {
    const last = result[result.length - 1];
    const lastVec = vecs.get(last.id)!;
    let bestId = '';
    let bestSim = -Infinity;
    for (const [id] of remaining) {
      const s = dot(lastVec, vecs.get(id)!);
      if (s > bestSim) {
        bestSim = s;
        bestId = id;
      }
    }
    // Chain broken (nothing meaningfully similar) — jump to the most central leftover.
    place(bestSim < 0.3 ? mostCentral(remaining, vecs) : bestId);
  }
  return result;
}

const ITEM_COLS =
  'id, type, name, file_path, thumb_path, mime, ext, size, width, height, duration_ms, date_taken, date_added, content_hash, folder_id';

/** Cluster all embedded images into stories. threshold: cosine sim cut-off. */
export async function buildStories(threshold: number): Promise<Story[]> {
  const db = await getDb();
  const items = await db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLS} FROM items WHERE type = 'image' AND embedding IS NOT NULL
     ORDER BY date_added DESC`
  );
  if (items.length < 2) return [];

  const n = Math.min(items.length, MAX_CLUSTER_INPUT);
  const used = items.slice(0, n);
  const rows = await getImageEmbeddings();
  const vecs = new Map<string, Float32Array>();
  for (let i = 0; i < n; i++) {
    const row = rows.find((r) => r.id === used[i].id);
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

  const stories: Story[] = [];
  let index = 1;
  for (const [, members] of [...clusters.entries()].sort((a, b) => b[1].length - a[1].length)) {
    if (members.length < 2) continue;
    const key = storyKeyOf(members.map((m) => m.id));
    const pins = (await getStoryPins(key)).filter((p) => members.some((m) => m.id === p));

    // a manually reordered sequence (if saved) is authoritative
    const saved = await getSavedStoryOrder(key);
    let ordered: VaultItem[] | null = null;
    if (saved && saved.length === members.length) {
      const byId = new Map(members.map((m) => [m.id, m]));
      if (saved.every((id) => byId.has(id))) {
        ordered = saved.map((id) => byId.get(id)!);
      }
    }
    if (!ordered) ordered = orderCluster(members, vecs, pins);

    stories.push({ key, title: `Story ${index}`, items: ordered, pins });
    index++;
  }
  return stories;
}
