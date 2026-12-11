import type { Story, VaultItem } from './types';
import { orderClusterWithGroups, planMergeMembers } from './story-order';
import { storyKeyOf } from './stories';
import { deleteStoryData, saveStoryOrder, setMergeGroup, setStoryPins } from './db';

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
 * 4. Attach the references + sequence to the merged story's key and clean up the
 *    two source stories' pin/order rows.
 *
 * The merged key is `storyKeyOf(combined members)`; if membership later shifts,
 * the saved order/pins are recovered through the existing overlap lookup.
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
  const key = storyKeyOf(members.map((m) => m.id));

  // Persist the merge BEFORE cleaning up the sources so the merged story exists
  // the moment the store refreshes.
  await setMergeGroup(
    members.map((m) => m.id),
    key
  );
  await setStoryPins(key, pins);
  await saveStoryOrder(
    key,
    items.map((i) => i.id)
  );
  await deleteStoryData(a.key);
  await deleteStoryData(b.key);

  return { key, members, items, groupStarts, pins };
}
