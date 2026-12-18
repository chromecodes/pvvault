import { describe, expect, it } from 'vitest';
import {
  EMBEDDING_MODEL_ID,
  MAX_INCREMENTAL_ADDS,
  MAX_REPS,
  STORY_ALGO_VERSION,
  classify,
  deltaRequiresFullBuild,
  emptyPayload,
  parsePayload,
  pickReps,
  pruneBuiltVideoKeys,
  reconcile,
  sanitizeGroupStarts,
  serializePayload,
  toCachedStory,
  type CacheDecision,
  type CachedStory,
  type StoryCacheMeta,
} from '../story-cache';
import { PIN_SIMILARITY } from '../story-order';
import type { Story, VaultItem } from '../types';

const item = (id: string, date = 0) => ({ id, date_added: date }) as VaultItem;
const vec = (x: number, y: number) => new Float32Array([x, y]);
const idFor = (ids: string[]) => `k:${[...ids].sort().join(',')}`;
const meta = (overrides: Partial<StoryCacheMeta> = {}): StoryCacheMeta => ({
  algo: STORY_ALGO_VERSION,
  model: EMBEDDING_MODEL_ID,
  threshold: 0.85,
  pinSimilarity: PIN_SIMILARITY,
  universeDigest: 'digest-1',
  ...overrides,
});

const story = (
  id: string,
  items: string[],
  groupStarts: number[],
  pins: string[],
  reps: string[]
): CachedStory => ({ id, title: `Story ${id}`, items, groupStarts, pins, reps });

const baseOpts = (vectors: Map<string, Float32Array>, items: VaultItem[], extra = {}) => ({
  threshold: 0.85,
  pinSimilarity: PIN_SIMILARITY,
  nextTitle: 1,
  pending: [] as string[],
  itemById: new Map(items.map((i) => [i.id, i])),
  vectors,
  idFor,
  ...extra,
});

describe('classify', () => {
  it('forces a full rebuild when there is no cache', () => {
    expect(classify(null, { threshold: 0.85, pinSimilarity: PIN_SIMILARITY }, 'd')).toBe('full');
  });

  it('is a hit when the signature matches', () => {
    const decision: CacheDecision = classify(
      meta(),
      { threshold: 0.85, pinSimilarity: PIN_SIMILARITY },
      'digest-1'
    );
    expect(decision).toBe('hit');
  });

  it('is incremental when only the universe changed', () => {
    expect(
      classify(meta(), { threshold: 0.85, pinSimilarity: PIN_SIMILARITY }, 'digest-2')
    ).toBe('incremental');
  });

  it('forces a full rebuild when a setting or the algorithm/model changed', () => {
    expect(classify(meta(), { threshold: 0.9, pinSimilarity: PIN_SIMILARITY }, 'digest-1')).toBe(
      'full'
    );
    expect(classify(meta(), { threshold: 0.85, pinSimilarity: 0.8 }, 'digest-1')).toBe('full');
    expect(
      classify(meta({ algo: STORY_ALGO_VERSION + 1 }), { threshold: 0.85, pinSimilarity: PIN_SIMILARITY }, 'digest-1')
    ).toBe('full');
    expect(
      classify(meta({ model: 'other-model' }), { threshold: 0.85, pinSimilarity: PIN_SIMILARITY }, 'digest-1')
    ).toBe('full');
  });

  it('ignores floating-point noise far below the slider precision', () => {
    expect(
      classify(meta(), { threshold: 0.85 + 1e-9, pinSimilarity: PIN_SIMILARITY - 1e-9 }, 'digest-1')
    ).toBe('hit');
  });
});

describe('deltaRequiresFullBuild', () => {
  it('allows small incremental passes', () => {
    expect(deltaRequiresFullBuild(0, 1000)).toBe(false);
    expect(deltaRequiresFullBuild(10, 1000)).toBe(false);
    expect(deltaRequiresFullBuild(25, 100)).toBe(false);
  });

  it('switches to a full rebuild above the absolute or relative guard', () => {
    expect(deltaRequiresFullBuild(MAX_INCREMENTAL_ADDS + 1, 0)).toBe(true);
    expect(deltaRequiresFullBuild(26, 100)).toBe(true);
  });

  it('has no ratio guard when nothing was cached yet', () => {
    expect(deltaRequiresFullBuild(100, 0)).toBe(false);
  });
});

describe('sanitizeGroupStarts', () => {
  it('always starts at 0 and drops out-of-range or duplicate indices', () => {
    expect(sanitizeGroupStarts(undefined, 0)).toEqual([]);
    expect(sanitizeGroupStarts(undefined, 4)).toEqual([0]);
    expect(sanitizeGroupStarts([2, 2, 0, 9, -1, 1.5, 3], 4)).toEqual([0, 2, 3]);
    expect(sanitizeGroupStarts([1], 4)).toEqual([0, 1]);
  });
});

describe('pickReps', () => {
  // Unit vectors at 0°, 45°, 90°, 135°, 180°.
  const ids = ['A', 'B', 'C', 'D', 'E'];
  const vectors = new Map<string, Float32Array>([
    ['A', vec(1, 0)],
    ['B', vec(Math.SQRT1_2, Math.SQRT1_2)],
    ['C', vec(0, 1)],
    ['D', vec(-Math.SQRT1_2, Math.SQRT1_2)],
    ['E', vec(-1, 0)],
  ]);

  it('puts pins first, then group heads, and respects the cap', () => {
    const reps = pickReps(ids, ['D'], [0], vectors, 3);
    expect(reps.slice(0, 2)).toEqual(['D', 'A']);
    expect(reps).toHaveLength(3);
    expect(new Set(reps).size).toBe(3);
  });

  it('spreads the remaining picks away from the selected frames', () => {
    // A is head; E is farthest, then C.
    expect(pickReps(ids, [], [0], vectors, 3)).toEqual(['A', 'E', 'C']);
  });

  it('ignores pins/reps that are not members and caps by default', () => {
    const reps = pickReps(ids, ['missing'], [0], vectors);
    expect(reps).not.toContain('missing');
    expect(reps.length).toBeLessThanOrEqual(MAX_REPS);
  });
});

describe('reconcile', () => {
  it('keeps stories and ids untouched when nothing changed', async () => {
    const A = item('A', 1);
    const B = item('B', 2);
    const cached = story('s1', ['A', 'B'], [0], [], ['A', 'B']);
    const vectors = new Map([
      ['A', vec(1, 0)],
      ['B', vec(0.9, 0.1)],
    ]);
    const out = await reconcile([cached], [], [], baseOpts(vectors, [A, B], { pending: [] }));
    expect(out.stories).toEqual([cached]);
    expect(out.removedStoryKeys).toEqual([]);
    expect(out.nextTitle).toBe(1);
  });

  it('repairs group boundaries and pins after deletions', async () => {
    const items = [item('A'), item('B'), item('C'), item('D')];
    const cached = story('s1', ['A', 'B', 'C', 'D'], [0, 2], ['A', 'C'], ['A', 'C']);
    const vectors = new Map([
      ['A', vec(1, 0)],
      ['B', vec(0.98, 0.2)],
      ['C', vec(0, 1)],
      ['D', vec(0.2, 0.98)],
    ]);
    const out = await reconcile(
      [cached],
      ['B', 'C'],
      [],
      baseOpts(vectors, items)
    );
    expect(out.removedStoryKeys).toEqual([]);
    expect(out.stories).toHaveLength(1);
    expect(out.stories[0].id).toBe('s1');
    expect(out.stories[0].items).toEqual(['A', 'D']);
    expect(out.stories[0].groupStarts).toEqual([0, 1]);
    expect(out.stories[0].pins).toEqual(['A']);
  });

  it('drops a story that falls below two members and reports its key', async () => {
    const A = item('A');
    const B = item('B');
    const cached = story('s1', ['A', 'B'], [0], [], ['A', 'B']);
    const out = await reconcile(
      [cached],
      ['A'],
      [],
      baseOpts(
        new Map([
          ['A', vec(1, 0)],
          ['B', vec(0, 1)],
        ]),
        [A, B]
      )
    );
    expect(out.stories).toEqual([]);
    expect(out.removedStoryKeys).toEqual(['s1']);
    // The lone survivor is not lost: it waits as a pending single.
    expect(out.pending).toEqual(['B']);
  });

  it('appends a new frame to the nearest story without re-keying it', async () => {
    const A1 = item('A1', 1);
    const A2 = item('A2', 2);
    const B1 = item('B1', 3);
    const B2 = item('B2', 4);
    const C = item('C', 5);
    const sa = story('sa', ['A1', 'A2'], [0], ['A1'], ['A1', 'A2']);
    const sb = story('sb', ['B1', 'B2'], [0], ['B1'], ['B1', 'B2']);
    const vectors = new Map([
      ['A1', vec(1, 0)],
      ['A2', vec(0.98, 0.2)],
      ['B1', vec(0, 1)],
      ['B2', vec(0.2, 0.98)],
      ['C', vec(0.1, 0.995)],
    ]);
    const out = await reconcile(
      [sa, sb],
      [],
      [{ item: C, vec: vectors.get('C')! }],
      baseOpts(vectors, [A1, A2, B1, B2, C])
    );
    expect(out.stories.find((s) => s.id === 'sa')).toEqual(sa);
    const next = out.stories.find((s) => s.id === 'sb')!;
    expect(next.id).toBe('sb');
    expect(next.items).toEqual(['B1', 'B2', 'C']);
    expect(out.pending).toEqual([]);
    expect(out.nextTitle).toBe(1);
  });

  it('appends a frame near a reference at the end of that reference group', async () => {
    const A = item('A');
    const X = item('X');
    const B = item('B');
    const Y = item('Y');
    const N = item('N', 9);
    const cached = story('s1', ['A', 'X', 'B', 'Y'], [0, 2], ['A', 'B'], ['A', 'B']);
    const vectors = new Map([
      ['A', vec(1, 0)],
      ['X', vec(0.99, 0.1)],
      ['B', vec(0, 1)],
      ['Y', vec(0.1, 0.99)],
      ['N', vec(0.98, 0.05)],
    ]);
    const out = await reconcile(
      [cached],
      [],
      [{ item: N, vec: vectors.get('N')! }],
      baseOpts(vectors, [A, X, B, Y, N])
    );
    expect(out.stories[0].items).toEqual(['A', 'X', 'N', 'B', 'Y']);
    expect(out.stories[0].groupStarts).toEqual([0, 3]);
  });

  it('opens a new tail group when a frame matches the story but no reference', async () => {
    const A = item('A');
    const X = item('X');
    const B = item('B');
    const Y = item('Y');
    const N = item('N', 9);
    const cached = story('s1', ['A', 'X', 'B', 'Y'], [0, 2], ['A', 'B'], ['A', 'B', 'X', 'Y']);
    const vectors = new Map([
      ['A', vec(1, 0)],
      ['X', vec(0.9, 0.4359)],
      ['B', vec(0, 1)],
      ['Y', vec(0.4359, 0.9)],
      ['N', vec(0.866, 0.5)],
    ]);
    const out = await reconcile(
      [cached],
      [],
      [{ item: N, vec: vectors.get('N')! }],
      baseOpts(vectors, [A, X, B, Y, N])
    );
    expect(out.stories[0].items).toEqual(['A', 'X', 'B', 'Y', 'N']);
    expect(out.stories[0].groupStarts).toEqual([0, 2, 4]);
    expect(out.stories[0].id).toBe('s1');
  });

  it('keeps unmatched frames pending until a peer arrives, then clusters them', async () => {
    const P1 = item('P1', 1);
    const P2 = item('P2', 2);
    const vectors = new Map([
      ['P1', vec(1, 0)],
      ['P2', vec(0.99, 0.1)],
    ]);

    const first = await reconcile(
      [],
      [],
      [{ item: P1, vec: vectors.get('P1')! }],
      baseOpts(vectors, [P1])
    );
    expect(first.stories).toEqual([]);
    expect(first.pending).toEqual(['P1']);

    const second = await reconcile(
      first.stories,
      [],
      [{ item: P2, vec: vectors.get('P2')! }],
      baseOpts(vectors, [P1, P2], { pending: first.pending, nextTitle: first.nextTitle })
    );
    expect(second.stories).toHaveLength(1);
    expect(second.stories[0].id).toBe(idFor(['P1', 'P2']));
    expect(second.stories[0].title).toBe('Story 1');
    expect(new Set(second.stories[0].items)).toEqual(new Set(['P1', 'P2']));
    expect(second.stories[0].pins).toEqual([]);
    expect(second.pending).toEqual([]);
    expect(second.nextTitle).toBe(2);
  });

  it('clusters new frames into a new story and keeps later additions on that id', async () => {
    const N1 = item('N1', 1);
    const N2 = item('N2', 2);
    const later = item('N3', 3);
    const vectors = new Map([
      ['N1', vec(1, 0)],
      ['N2', vec(0.99, 0.1)],
      ['N3', vec(0.98, 0.05)],
    ]);

    const first = await reconcile(
      [],
      [],
      [
        { item: N1, vec: vectors.get('N1')! },
        { item: N2, vec: vectors.get('N2')! },
      ],
      baseOpts(vectors, [N1, N2])
    );
    expect(first.stories).toHaveLength(1);
    const id = first.stories[0].id;
    expect(first.stories[0].title).toBe('Story 1');

    const second = await reconcile(
      first.stories,
      [],
      [{ item: later, vec: vectors.get('N3')! }],
      baseOpts(vectors, [N1, N2, later], { nextTitle: first.nextTitle })
    );
    expect(second.stories).toHaveLength(1);
    expect(second.stories[0].id).toBe(id);
    expect(second.stories[0].items).toContain('N3');
    expect(second.nextTitle).toBe(2);
  });

  it('does not resurrect removed ids from a stale addition feed', async () => {
    const A = item('A');
    const B = item('B');
    const cached = story('s1', ['A', 'B'], [0], [], ['A', 'B']);
    const vectors = new Map([
      ['A', vec(1, 0)],
      ['B', vec(0.9, 0.1)],
    ]);
    const out = await reconcile(
      [cached],
      ['B'],
      [{ item: B, vec: vectors.get('B')! }],
      baseOpts(vectors, [A, B])
    );
    expect(out.stories).toEqual([]);
    expect(out.removedStoryKeys).toEqual(['s1']);
    expect(out.pending).toEqual(['A']);
    expect(out.pending).not.toContain('B');
  });
});

describe('reconcile pending retention (1.4.5)', () => {
  // Deterministic pseudo-random unit vectors in 256 dims: pairwise dots
  // stay well below the 0.85 threshold, so every frame is a true single.
  const randVec = (seed: { s: number }, dim = 256): Float32Array => {
    const v = new Float32Array(dim);
    let norm = 0;
    for (let i = 0; i < dim; i++) {
      seed.s = (seed.s * 1103515245 + 12345) & 0x7fffffff;
      v[i] = seed.s / 0x7fffffff - 0.5;
      norm += v[i] * v[i];
    }
    const inv = 1 / Math.sqrt(norm);
    for (let i = 0; i < dim; i++) v[i] *= inv;
    return v;
  };

  it('retains singles beyond the old 200 cap and pairs the oldest with a new frame', async () => {
    const seed = { s: 987654321 };
    const N = 250;
    const items: VaultItem[] = [];
    const vectors = new Map<string, Float32Array>();
    for (let i = 0; i < N; i++) {
      const id = `s${i}`;
      items.push(item(id, i)); // s0 oldest
      vectors.set(id, randVec(seed));
    }
    const partner = new Float32Array(vectors.get('s0')!);
    partner[0] += 0.01;
    const partnerItem = item('partner', N);
    items.push(partnerItem);
    vectors.set('partner', partner);
    const pending = items.slice(0, N).map((i) => i.id).reverse(); // newest first, as persisted

    const out = await reconcile(
      [],
      [],
      [{ item: partnerItem, vec: partner }],
      baseOpts(vectors, items, { pending })
    );
    expect(out.stories).toHaveLength(1);
    expect(new Set(out.stories[0].items)).toEqual(new Set(['s0', 'partner']));
    // All other singles retained — no silent drop at 200.
    expect(out.pending).toHaveLength(N - 1);
    expect(out.pending).toContain('s1');
  });

  it('heals a dropped single by pairing it with a retained pending single', async () => {
    const H = item('H', 1);
    const P = item('P', 2);
    const vectors = new Map([
      ['H', vec(1, 0)],
      ['P', vec(0.99, 0.1)],
    ]);
    const out = await reconcile(
      [],
      [],
      [],
      baseOpts(vectors, [H, P], { pending: ['P', 'H'], healIds: ['H'] })
    );
    expect(out.stories).toHaveLength(1);
    expect(new Set(out.stories[0].items)).toEqual(new Set(['H', 'P']));
    expect(out.pending).toEqual([]);
  });

  it('does not pair two heal ids with each other (full rebuild rechecks those)', async () => {
    const H1 = item('H1', 1);
    const H2 = item('H2', 2);
    const vectors = new Map([
      ['H1', vec(1, 0)],
      ['H2', vec(0.99, 0.1)],
    ]);
    const out = await reconcile(
      [],
      [],
      [],
      baseOpts(vectors, [H1, H2], { pending: ['H2', 'H1'], healIds: ['H1', 'H2'] })
    );
    expect(out.stories).toEqual([]);
    expect(new Set(out.pending)).toEqual(new Set(['H1', 'H2']));
  });

  it('does not re-pair two established pending singles without a fresh frame', async () => {
    const P1 = item('P1', 1);
    const P2 = item('P2', 2);
    const vectors = new Map([
      ['P1', vec(1, 0)],
      ['P2', vec(0.99, 0.1)],
    ]);
    const out = await reconcile(
      [],
      [],
      [],
      baseOpts(vectors, [P1, P2], { pending: ['P2', 'P1'] })
    );
    expect(out.stories).toEqual([]);
    expect(new Set(out.pending)).toEqual(new Set(['P1', 'P2']));
  });
});

describe('toCachedStory', () => {
  it('persists ids, sanitizes groups and filters pins to members', () => {
    const members = [item('A'), item('B'), item('C')];
    const ui: Story = {
      key: 's1',
      title: 'Story 1',
      members,
      items: members,
      groupStarts: [0, 1, 99],
      pins: ['B', 'missing'],
    };
    const cached = toCachedStory(ui, undefined, null);
    expect(cached).toEqual({
      id: 's1',
      title: 'Story 1',
      items: ['A', 'B', 'C'],
      groupStarts: [0, 1],
      pins: ['B'],
      reps: ['B'],
    });
  });

  it('carries usable reps when no vectors are loaded', () => {
    const members = [item('A'), item('B')];
    const ui: Story = {
      key: 's1',
      title: 'Story 1',
      members,
      items: members,
      groupStarts: [0],
      pins: [],
    };
    const previous = story('s1', ['A', 'B'], [0], [], ['B', 'gone']);
    expect(toCachedStory(ui, previous, null).reps).toEqual(['B']);
  });
});

describe('payload serialization', () => {
  it('round-trips a payload', () => {
    const payload = {
      ...emptyPayload(['b', 'a', 'a']),
      stories: [story('s1', ['A', 'B'], [0], ['A'], ['A', 'B'])],
      pending: ['P'],
      nextTitle: 3,
      builtVideoKeys: { s1: 'video-key' },
      builtAt: 123,
    };
    expect(parsePayload(serializePayload(payload))).toEqual({
      ...payload,
      known: ['b', 'a'],
    });
  });

  it('returns null for corrupt or foreign payloads', () => {
    expect(parsePayload(null)).toBeNull();
    expect(parsePayload('')).toBeNull();
    expect(parsePayload('not json')).toBeNull();
    expect(parsePayload('[]')).toBeNull();
    expect(parsePayload(JSON.stringify({ v: 2, stories: [] }))).toBeNull();
    expect(parsePayload(JSON.stringify({ v: 1 }))).toBeNull();
    expect(
      parsePayload(JSON.stringify({ v: 1, stories: [{ id: 'x' }], pending: [], known: [], nextTitle: 1 }))
    ).toBeNull();
  });

  it('normalizes persisted rows instead of trusting them', () => {
    const parsed = parsePayload(
      JSON.stringify({
        v: 1,
        stories: [
          {
            id: 's1',
            title: 'Story 1',
            items: ['A', 'B', 'A'],
            groupStarts: [5, 1, 1],
            pins: ['B', 'missing'],
            reps: ['A', 'nope'],
          },
        ],
        pending: ['P', 'P'],
        known: [],
        nextTitle: 0,
        builtVideoKeys: { s1: 'k', s2: 42 },
        builtAt: 'nope',
      })
    )!;
    expect(parsed).not.toBeNull();
    expect(parsed.stories[0].items).toEqual(['A', 'B']);
    expect(parsed.stories[0].groupStarts).toEqual([0, 1]);
    expect(parsed.stories[0].pins).toEqual(['B']);
    expect(parsed.stories[0].reps).toEqual(['A']);
    expect(parsed.pending).toEqual(['P']);
    expect(parsed.nextTitle).toBe(1);
    expect(parsed.builtVideoKeys).toEqual({ s1: 'k' });
    expect(parsed.builtAt).toBe(0);
  });
});

describe('pruneBuiltVideoKeys', () => {
  it('keeps only keys whose story still exists', () => {
    expect(
      pruneBuiltVideoKeys({ s1: 'a', s2: 'b' }, [story('s1', ['A', 'B'], [0], [], [])])
    ).toEqual({ s1: 'a' });
  });
});
