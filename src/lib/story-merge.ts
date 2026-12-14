import type { Story, VaultItem } from './types';
import { orderClusterWithGroups, planMergeMembers } from './story-order';
import { deleteStoryData, setMergeGroup } from './db';

export interface MergedStory {
  /** key of the merged story (= its merge-group id) */
  key: string;
  members: VaultItem[];
  items: VaultItem[];
  groupStarts: number[];
  pins: string[];
}

/**
 * Merges story `b` into story `a`:
 *
 * 1. Union both member sets (A's frames first) and both reference sets
 *    (A's references first), filtered to surviving members.
 * 2. Re-order the combined cluster around those references
 *    (`[ref …matches][ref …matches]…[remaining]`).
 * 3. Persist a merge group so clustering keeps the combined members together on
 *    every rebuild, regardless of the similarity threshold.
 * 4. Drop B's pin/order rows. A's key is kept as the merged story id, so route
 *    keys and pins survive the merge (v1.2.5 stable ids).
 *
 * Pins/orders for the merged story and the build-cache payload are written by
 * the caller (`commitStories`) in one transaction with those rows.
 */
export async function mergeStories(
  a: Story,
  b: Story,
  vecs: Map<string, Float32Array>,
  pinSimilarity: number
): Promise<MergedStory> {
  const { members, pins } = planMergeMembers(
    a.members ?? a.items,
    b.members ?? b.items,
    a.pins ?? [],
    b.pins ?? []
  );
  const { items, groupStarts } = await orderClusterWithGroups(members, vecs, pins, pinSimilarity);
  const key = a.key;

  // Persist the merge BEFORE dropping B so the merged story exists the moment
  // the store refreshes. A's existing pins are re-written by commitStories.
  await setMergeGroup(
    members.map((m) => m.id),
    key
  );
  await deleteStoryData(b.key);

  return { key, members, items, groupStarts, pins };
}
