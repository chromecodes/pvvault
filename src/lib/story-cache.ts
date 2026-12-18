import { dot, orderClusterWithGroups } from './story-order';
import type { Story, VaultItem } from './types';

/**
 * Persistent story build cache — pure logic (no DB / crypto / native imports) so
 * the incremental reconcile can be unit-tested in isolation.
 *
 * The cache stores ids only. Item metadata and vectors are rehydrated from the
 * vault DB; `known` is the set of embedded image ids the cache was built
 * against, so anywhere beyond the memory input cap is not mistaken for a new
 * import on the next check.
 */

/** Bump whenever clustering/ordering semantics change (forces one full rebuild). */
export const STORY_ALGO_VERSION = 3;
/** Embedding model identity; a model swap invalidates the cache. */
export const EMBEDDING_MODEL_ID = 'mobilenet_v2_fv/1280';

/** Representative frames used to match future imports (pins + group heads + spread). */
export const MAX_REPS = 16;
/**
 * Embedded singles kept out of stories. Ids-only payload: retaining every
 * single costs ~36 bytes each, and dropping them (old cap 200) silently
 * excluded older singles from ever pairing again — `known` still marked
 * them processed. The cap now only guards pathological payloads; the
 * delta pair restriction in reconcile() keeps incremental cost bounded
 * regardless of pending size.
 */
export const PENDING_CAP = 100000;
/** Above this many new images a full rebuild is cheaper and more accurate. */
export const MAX_INCREMENTAL_ADDS = 500;
/** Above this fraction of cached members a full rebuild is safer. */
export const MAX_INCREMENTAL_RATIO = 0.25;
/** A frame this close to an existing rep does not need to become a rep. */
export const REP_ADD_SIMILARITY = 0.98;

export interface CachedStory {
  /** Stable id (route key + pins/orders key). */
  id: string;
  title: string;
  /** Displayed order; the member set is exactly this set. */
  items: string[];
  /** Indices in `items` where a similarity group begins. */
  groupStarts: number[];
  /** Reference frames (in user order). */
  pins: string[];
  /** Frames used to match future imports (≤ {@link MAX_REPS}). */
  reps: string[];
}

export interface StoryBuildPayload {
  v: 1;
  stories: CachedStory[];
  /** Embedded singles not in any story (hidden from the UI). */
  pending: string[];
  /** Monotonic story-title counter. */
  nextTitle: number;
  /** story id → last encoded video key (drives the staged Rebuild badge). */
  builtVideoKeys: Record<string, string>;
  /** Every embedded image id known when this build was written. */
  known: string[];
  builtAt: number;
}

export interface StoryCacheMeta {
  algo: number;
  model: string;
  threshold: number;
  pinSimilarity: number;
  universeDigest: string;
}

export interface StoryCacheSettings {
  threshold: number;
  pinSimilarity: number;
}

export type CacheDecision = 'hit' | 'incremental' | 'full';

/** Signature comparison: settings/algo/model changes force a full rebuild. */
export function classify(
  cache: StoryCacheMeta | null,
  settings: StoryCacheSettings,
  universeDigest: string
): CacheDecision {
  if (!cache) return 'full';
  if (cache.algo !== STORY_ALGO_VERSION || cache.model !== EMBEDDING_MODEL_ID) return 'full';
  if (
    Math.abs(cache.threshold - settings.threshold) > 1e-6 ||
    Math.abs(cache.pinSimilarity - settings.pinSimilarity) > 1e-6
  ) {
    return 'full';
  }
  return cache.universeDigest === universeDigest ? 'hit' : 'incremental';
}

/** Delta guard: never let an incremental pass degrade into a second full build. */
export function deltaRequiresFullBuild(addedCount: number, cachedMemberCount: number): boolean {
  if (addedCount > MAX_INCREMENTAL_ADDS) return true;
  if (cachedMemberCount <= 0) return false;
  return addedCount > cachedMemberCount * MAX_INCREMENTAL_RATIO;
}

export function emptyPayload(known: string[] = []): StoryBuildPayload {
  return {
    v: 1,
    stories: [],
    pending: [],
    nextTitle: 1,
    builtVideoKeys: {},
    known,
    builtAt: Date.now(),
  };
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return null;
  return [...new Set(value as string[])];
}

function numberArray(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    return null;
  }
  return value as number[];
}

/** JSON payload written to `story_build_cache.payload`. */
export function serializePayload(payload: StoryBuildPayload): string {
  return JSON.stringify(payload);
}

/**
 * Parse a persisted payload defensively: the DB row may come from an older
 * build or a partial write, and a corrupt cache must degrade to a full rebuild
 * instead of crashing launch.
 */
export function parsePayload(raw: string | null | undefined): StoryBuildPayload | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  if (obj.v !== 1 || !Array.isArray(obj.stories)) return null;

  const stories: CachedStory[] = [];
  for (const entry of obj.stories) {
    if (!entry || typeof entry !== 'object') return null;
    const s = entry as Record<string, unknown>;
    const items = stringArray(s.items);
    const pins = stringArray(s.pins);
    const reps = stringArray(s.reps);
    const groupStarts = numberArray(s.groupStarts);
    if (typeof s.id !== 'string' || typeof s.title !== 'string') return null;
    if (!items || !pins || !reps || !groupStarts || items.length === 0) return null;
    stories.push({
      id: s.id,
      title: s.title,
      items,
      groupStarts: sanitizeGroupStarts(groupStarts, items.length),
      pins: pins.filter((p) => items.includes(p)),
      reps: reps.filter((r) => items.includes(r)),
    });
  }

  const pending = stringArray(obj.pending);
  const known = stringArray(obj.known);
  if (!pending || !known) return null;
  if (typeof obj.nextTitle !== 'number' || !Number.isFinite(obj.nextTitle)) return null;
  const rawKeys =
    obj.builtVideoKeys && typeof obj.builtVideoKeys === 'object'
      ? (obj.builtVideoKeys as Record<string, unknown>)
      : {};
  const builtVideoKeys: Record<string, string> = {};
  for (const [id, key] of Object.entries(rawKeys)) {
    if (typeof key === 'string') builtVideoKeys[id] = key;
  }

  return {
    v: 1,
    stories,
    pending,
    nextTitle: Math.max(1, Math.floor(obj.nextTitle)),
    builtVideoKeys,
    known,
    builtAt: typeof obj.builtAt === 'number' ? obj.builtAt : 0,
  };
}

export function pruneBuiltVideoKeys(
  map: Record<string, string>,
  stories: readonly CachedStory[]
): Record<string, string> {
  const ids = new Set(stories.map((s) => s.id));
  const out: Record<string, string> = {};
  for (const [id, key] of Object.entries(map)) {
    if (ids.has(id)) out[id] = key;
  }
  return out;
}

/** Normalize group starts to sorted, unique indices in `[0, length)`, starting at 0. */
export function sanitizeGroupStarts(starts: readonly number[] | undefined, length: number): number[] {
  if (length <= 0) return [];
  const clean = [...new Set((starts ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n < length))]
    .sort((a, b) => a - b);
  if (clean.length === 0 || clean[0] !== 0) clean.unshift(0);
  return clean;
}

function splitGroups(items: readonly string[], starts: readonly number[]): string[][] {
  const bounds = sanitizeGroupStarts(starts, items.length);
  return bounds.map((start, i) =>
    items.slice(start, i + 1 < bounds.length ? bounds[i + 1] : items.length)
  );
}

function flattenGroups(groups: readonly string[][]): { items: string[]; groupStarts: number[] } {
  const items: string[] = [];
  const groupStarts: number[] = [];
  for (const group of groups) {
    if (group.length === 0) continue;
    groupStarts.push(items.length);
    items.push(...group);
  }
  return { items, groupStarts };
}

function maxSimilarity(
  vec: Float32Array,
  ids: readonly string[],
  vectors: ReadonlyMap<string, Float32Array>
): number {
  let best = -Infinity;
  for (const id of ids) {
    const other = vectors.get(id);
    if (!other) continue;
    const sim = dot(vec, other);
    if (sim > best) best = sim;
  }
  return best;
}

/**
 * Choose up to `cap` representative frames: pins first, then group heads, then
 * deterministic farthest-point samples (spread across the story).
 */
export function pickReps(
  items: readonly string[],
  pins: readonly string[],
  groupStarts: readonly number[] | undefined,
  vectors: ReadonlyMap<string, Float32Array>,
  cap: number = MAX_REPS
): string[] {
  const memberSet = new Set(items);
  const selected: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (selected.length >= cap || seen.has(id) || !memberSet.has(id)) return;
    seen.add(id);
    selected.push(id);
  };

  for (const pin of pins) add(pin);
  for (const start of sanitizeGroupStarts(groupStarts, items.length)) add(items[start]);

  if (selected.length >= cap || items.length === 0) return selected;

  // Walking every member × rep × 1280 dims would be expensive on a large
  // library; an evenly spaced sample is deterministic and still spread out.
  const stride = Math.max(1, Math.ceil(items.length / 512));
  const candidates: string[] = [];
  for (let i = 0; i < items.length; i += stride) {
    if (!seen.has(items[i])) candidates.push(items[i]);
  }

  while (selected.length < cap && candidates.length > 0) {
    let bestIdx = -1;
    let bestDistance = -1;
    for (let i = 0; i < candidates.length; i++) {
      const id = candidates[i];
      const vec = vectors.get(id);
      if (!vec) continue;
      const sim = maxSimilarity(vec, selected, vectors);
      const distance = Number.isFinite(sim) ? 1 - sim : 2;
      if (distance > bestDistance) {
        bestDistance = distance;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const chosen = candidates[bestIdx];
    candidates.splice(bestIdx, 1);
    selected.push(chosen);
    seen.add(chosen);
  }
  return selected;
}

export interface AddedFrame {
  item: VaultItem;
  vec: Float32Array;
}

export interface ReconcileOptions {
  threshold: number;
  pinSimilarity: number;
  nextTitle: number;
  /** Embedded singles from the previous payload. */
  pending: readonly string[];
  /**
   * Legacy dropped singles being healed this pass (1.4.5): ids that prior
   * payloads left out of both stories and pending (pre-uncap payloads).
   * The store merges them into `pending`; pairs with exactly one heal id
   * are rechecked so a dropped single can still pair with a retained
   * single or a new frame. Heal×heal pairs are skipped (both were already
   * measured dissimilar in their day; a full rebuild rechecks them).
   */
  healIds?: readonly string[];
  /** Item metadata for pending + added ids (and anything else available). */
  itemById: ReadonlyMap<string, VaultItem>;
  /** L2-normalized vectors for reps, pins, pending and added ids. */
  vectors: ReadonlyMap<string, Float32Array>;
  /** Stable id generator for new stories (the store passes `storyKeyOf`). */
  idFor: (memberIds: string[]) => string;
  maxReps?: number;
  pendingCap?: number;
}

export interface ReconcileResult {
  stories: CachedStory[];
  pending: string[];
  nextTitle: number;
  /** Story keys that disappeared (their pin/order rows can be deleted). */
  removedStoryKeys: string[];
}

function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

function addRep(
  reps: readonly string[],
  id: string,
  vec: Float32Array,
  vectors: ReadonlyMap<string, Float32Array>,
  cap: number
): string[] {
  if (reps.includes(id) || reps.length >= cap) return [...reps];
  const sim = maxSimilarity(vec, reps, vectors);
  if (Number.isFinite(sim) && sim >= REP_ADD_SIMILARITY) return [...reps];
  return [...reps, id];
}

function placeInStory(
  story: CachedStory,
  id: string,
  vec: Float32Array,
  opts: ReconcileOptions
): void {
  const cap = opts.maxReps ?? MAX_REPS;
  const memberSet = new Set(story.items);
  const pins = story.pins.filter((p) => memberSet.has(p));
  const groups = splitGroups(story.items, story.groupStarts);

  let target = -1;
  if (pins.length > 0) {
    let bestPin = '';
    let bestSim = -Infinity;
    for (const pin of pins) {
      const pv = opts.vectors.get(pin);
      if (!pv) continue;
      const sim = dot(pv, vec);
      if (sim > bestSim) {
        bestSim = sim;
        bestPin = pin;
      }
    }
    if (bestPin && bestSim >= opts.pinSimilarity) {
      target = groups.findIndex((group) => group[0] === bestPin);
    }
    // A story whose every frame is claimed by a reference gets a new tail group.
    if (target < 0 && groups.length > pins.length) target = groups.length - 1;
  } else if (groups.length > 0) {
    target = groups.length - 1;
  }

  if (target < 0) groups.push([id]);
  else groups[target].push(id);

  const flat = flattenGroups(groups);
  story.items = flat.items;
  story.groupStarts = flat.groupStarts;
  story.pins = pins;
  story.reps = addRep(
    story.reps.filter((r) => memberSet.has(r) || r === id),
    id,
    vec,
    opts.vectors,
    cap
  );
}

function withoutRemoved(story: CachedStory, removed: ReadonlySet<string>, opts: ReconcileOptions): CachedStory | null {
  const cap = opts.maxReps ?? MAX_REPS;
  const groups = splitGroups(story.items, story.groupStarts)
    .map((group) => group.filter((id) => !removed.has(id)))
    .filter((group) => group.length > 0);
  const flat = flattenGroups(groups);
  if (flat.items.length < 2) return null;

  const memberSet = new Set(flat.items);
  const pins = story.pins.filter((p) => memberSet.has(p));
  const reps = pickReps(flat.items, pins, flat.groupStarts, opts.vectors, cap);
  return {
    id: story.id,
    title: story.title,
    items: flat.items,
    groupStarts: flat.groupStarts,
    pins,
    reps,
  };
}

/**
 * Reconcile a persisted build with the current vault:
 * removals are filtered out, additions join their nearest story (appended at the
 * end of the matching reference group), and the new frames cluster among
 * themselves (plus previous singles) into new stories.
 */
export async function reconcile(
  cachedStories: readonly CachedStory[],
  removedIds: readonly string[],
  added: readonly AddedFrame[],
  opts: ReconcileOptions
): Promise<ReconcileResult> {
  const cap = opts.maxReps ?? MAX_REPS;
  const removed = new Set(removedIds);
  const removedStoryKeys: string[] = [];
  const stranded: string[] = [];
  const stories: CachedStory[] = [];

  for (const cached of cachedStories) {
    const touched =
      removed.size > 0 &&
      (cached.items.some((id) => removed.has(id)) || cached.pins.some((id) => removed.has(id)));
    if (!touched) {
      const items = [...cached.items];
      const groupStarts = sanitizeGroupStarts(cached.groupStarts, items.length);
      if (items.length < 2) {
        removedStoryKeys.push(cached.id);
        stranded.push(...items);
        continue;
      }
      const memberSet = new Set(items);
      const pins = cached.pins.filter((p) => memberSet.has(p));
      const reps = cached.reps.filter((r) => memberSet.has(r)).slice(0, cap);
      stories.push({ ...cached, items, groupStarts, pins, reps });
      continue;
    }
    const next = withoutRemoved(cached, removed, opts);
    if (!next) {
      removedStoryKeys.push(cached.id);
      // Keep the last surviving frame in the universe as a pending single so a
      // future import can form a story with it again.
      stranded.push(...cached.items.filter((id) => !removed.has(id)));
    } else {
      stories.push(next);
    }
  }

  const existingIds = new Set(stories.map((s) => s.id));
  const unmatched: string[] = [];
  const additions = added
    .filter((a) => !removed.has(a.item.id))
    .sort((a, b) => a.item.date_added - b.item.date_added);

  for (const frame of additions) {
    let best = -1;
    let bestSim = -Infinity;
    for (let i = 0; i < stories.length; i++) {
      const sim = maxSimilarity(frame.vec, stories[i].reps, opts.vectors);
      if (sim > bestSim) {
        bestSim = sim;
        best = i;
      }
    }
    if (best >= 0 && bestSim >= opts.threshold) placeInStory(stories[best], frame.item.id, frame.vec, opts);
    else unmatched.push(frame.item.id);
  }

  // Delta clustering: only previous singles + this pass's unmatched frames +
  // frames stranded by a deletion that broke their story.
  const candidateIds = [
    ...new Set([
      ...opts.pending.filter((id) => !removed.has(id) && opts.itemById.has(id)),
      ...stranded.filter((id) => !removed.has(id) && opts.itemById.has(id)),
      ...unmatched,
    ]),
  ].filter((id) => opts.itemById.has(id));

  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    while (parent.get(id) !== root) {
      const next = parent.get(id)!;
      parent.set(id, root);
      id = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const id of candidateIds) parent.set(id, id);

  // Pair restriction (1.4.5): pending×pending pairs were already measured
  // (in)similar when they became singles, at this same threshold — only
  // pairs involving a fresh frame (unmatched additions, stranded
  // survivors) or exactly one heal id can produce a new edge. This keeps
  // delta clustering O(pending × fresh) instead of O(pending²), which is
  // what allows the pending list to be uncapped.
  const fresh = new Set<string>([...unmatched, ...stranded]);
  const heal = new Set<string>(opts.healIds ?? []);
  let pairChecks = 0;
  for (let i = 0; i < candidateIds.length; i++) {
    const a = opts.vectors.get(candidateIds[i]);
    if (!a) continue;
    for (let j = i + 1; j < candidateIds.length; j++) {
      const idA = candidateIds[i];
      const idB = candidateIds[j];
      if (!fresh.has(idA) && !fresh.has(idB) && heal.has(idA) === heal.has(idB)) continue;
      const b = opts.vectors.get(idB);
      if (!b) continue;
      if (dot(a, b) >= opts.threshold) union(idA, idB);
      if (++pairChecks % 8192 === 0) await yieldToUI();
    }
  }

  const components = new Map<string, string[]>();
  for (const id of candidateIds) {
    const root = find(id);
    const list = components.get(root) ?? [];
    list.push(id);
    components.set(root, list);
  }

  const dateOf = (id: string) => opts.itemById.get(id)?.date_added ?? 0;
  const orderedComponents = [...components.values()].sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return Math.min(...a.map(dateOf)) - Math.min(...b.map(dateOf));
  });

  let nextTitle = opts.nextTitle;
  const singles: string[] = [];
  for (const component of orderedComponents) {
    const members = component
      .map((id) => opts.itemById.get(id))
      .filter((item): item is VaultItem => !!item);
    if (members.length < 2) {
      singles.push(...component);
      continue;
    }
    members.sort((a, b) => a.date_added - b.date_added);
    const { items, groupStarts } = await orderClusterWithGroups(
      members,
      new Map(opts.vectors),
      [],
      opts.pinSimilarity
    );
    const memberIds = items.map((i) => i.id);
    let id = opts.idFor(memberIds);
    while (existingIds.has(id)) id = `${opts.idFor(memberIds)}-${nextTitle}`;
    existingIds.add(id);

    stories.push({
      id,
      title: `Story ${nextTitle}`,
      items: memberIds,
      groupStarts,
      pins: [],
      reps: pickReps(memberIds, [], groupStarts, opts.vectors, cap),
    });
    nextTitle++;
  }

  // Candidates without a vector cannot be clustered yet — keep them hidden.
  const singleSet = new Set(singles);
  for (const id of candidateIds) {
    if (!opts.vectors.has(id)) singleSet.add(id);
  }

  const pending = [...singleSet]
    .filter((id) => opts.itemById.has(id))
    .sort((a, b) => dateOf(b) - dateOf(a))
    .slice(0, opts.pendingCap ?? PENDING_CAP);

  return { stories, pending, nextTitle, removedStoryKeys };
}

/** Convert a UI story to its persisted shape, reusing existing reps when present. */
export function toCachedStory(
  story: Story,
  previous: CachedStory | undefined,
  vectors: ReadonlyMap<string, Float32Array> | null,
  cap: number = MAX_REPS
): CachedStory {
  const items = story.items.map((i) => i.id);
  const memberSet = new Set(items);
  const pins = story.pins.filter((p) => memberSet.has(p));
  const groupStarts = sanitizeGroupStarts(story.groupStarts, items.length);
  const carried = (previous?.reps ?? []).filter((id) => memberSet.has(id));
  const reps = vectors
    ? pickReps(items, pins, groupStarts, vectors, cap)
    : [...new Set([...pins, ...carried])].slice(0, cap);
  return { id: story.key, title: story.title, items, groupStarts, pins, reps };
}
