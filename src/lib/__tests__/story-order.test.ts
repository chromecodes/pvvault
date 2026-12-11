import { describe, expect, it } from 'vitest';
import {
  orderCluster,
  orderClusterWithGroups,
  planMergeMembers,
  reorderWithinGroups,
} from '../story-order';
import type { VaultItem } from '../types';

const item = (id: string) => ({ id }) as VaultItem;
const vec = (x: number, y: number) => new Float32Array([x, y]);
const ids = (arr: VaultItem[]) => arr.map((i) => i.id);

const A = item('A');
const B = item('B');
const nearA1 = item('nearA1');
const nearA2 = item('nearA2');
const nearB1 = item('nearB1');
const noise = item('noise');
const mid = item('mid');
const all = [A, B, nearA1, nearA2, nearB1, noise, mid];

const vecs = new Map<string, Float32Array>([
  ['A', vec(1, 0)],
  ['B', vec(0, 1)],
  ['nearA1', vec(0.99, 0.14)],
  ['nearA2', vec(0.98, 0.2)],
  ['nearB1', vec(0.14, 0.99)],
  ['noise', vec(-1, 0)],
  ['mid', vec(0.7, 0.7)],
]);

describe('orderClusterWithGroups', () => {
  it('keeps every member when there are no pins', async () => {
    const out = await orderCluster(all, vecs, []);
    expect(out).toHaveLength(7);
    expect(new Set(ids(out))).toEqual(new Set(ids(all)));
  });

  it('puts a single reference first, its matches next, then the rest', async () => {
    const { items, groupStarts } = await orderClusterWithGroups(all, vecs, ['A']);
    expect(items).toHaveLength(7);
    expect(items[0].id).toBe('A');
    expect(ids(items).slice(1, 3)).toEqual(['nearA1', 'nearA2']);
    expect(groupStarts).toEqual([0, 3]);
  });

  it('creates one segment per reference', async () => {
    const { items, groupStarts } = await orderClusterWithGroups(all, vecs, ['A', 'B']);
    expect(ids(items)).toEqual(['A', 'nearA1', 'nearA2', 'B', 'nearB1', 'mid', 'noise']);
    expect(groupStarts).toEqual([0, 3, 5]);
  });

  it('sends a shared frame to the closest reference', async () => {
    const unit = (x: number, y: number) => {
      const n = Math.hypot(x, y);
      return new Float32Array([x / n, y / n]);
    };
    const r1 = item('R1');
    const r2 = item('R2');
    const shared = item('shared');
    const cv = new Map<string, Float32Array>([
      ['R1', unit(1, 0)],
      ['R2', unit(0.98, 0.199)],
      ['shared', unit(0.97, 0.24)],
    ]);
    const { items } = await orderClusterWithGroups([r1, r2, shared], cv, ['R1', 'R2'], 0.8);
    expect(ids(items)).toEqual(['R1', 'R2', 'shared']);
  });
});

describe('planMergeMembers', () => {
  it('unions members (A first) and dedupes', () => {
    const { members } = planMergeMembers([A, nearA1], [B, A, nearB1], [], []);
    expect(ids(members)).toEqual(['A', 'nearA1', 'B', 'nearB1']);
  });

  it('keeps references in order (A first), drops ones not in the union', () => {
    const { pins } = planMergeMembers([A, nearA1], [B, nearB1], ['nearA1', 'A'], ['B', 'gone']);
    expect(pins).toEqual(['nearA1', 'A', 'B']);
  });

  it('never duplicates a reference pinned in both stories', () => {
    const { pins } = planMergeMembers([A, B], [A, B], ['A'], ['B', 'A']);
    expect(pins).toEqual(['A', 'B']);
  });
});

describe('reorderWithinGroups', () => {
  it('reorders only within groups and keeps the head', async () => {
    const { items, groupStarts } = await orderClusterWithGroups(all, vecs, ['A', 'B']);
    const desired = [...ids(items)].reverse();
    const out = reorderWithinGroups(items, groupStarts, desired, ['A', 'B']);
    expect(out[0].id).toBe('A');
    expect(out[3].id).toBe('B');
    expect(ids(out)).toEqual(['A', 'nearA2', 'nearA1', 'B', 'nearB1', 'noise', 'mid']);
  });

  it('applies a free order when there are no references', () => {
    const base = [A, B, nearA1, noise];
    const out = reorderWithinGroups(base, [0], ['noise', 'nearA1'], []);
    expect(ids(out)).toEqual(['noise', 'nearA1', 'A', 'B']);
  });
});
