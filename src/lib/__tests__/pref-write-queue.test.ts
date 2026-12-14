import { describe, expect, it } from 'vitest';
import { createPrefWriteQueue } from '../pref-write-queue';

describe('pref write queue', () => {
  it('drains writes strictly in call order', async () => {
    const writes: string[] = [];
    const q = createPrefWriteQueue(async (key, value) => {
      await Promise.resolve();
      writes.push(`${key}=${value}`);
    });

    q.queue('viewMode', 'list');
    q.queue('storyThreshold', '0.8');
    q.queue('viewMode', 'grid');

    await q.flush();
    expect(writes).toEqual(['viewMode=list', 'storyThreshold=0.8', 'viewMode=grid']);
    expect(q.pending()).toBe(0);
  });

  it('serializes writes instead of interleaving them', async () => {
    let active = 0;
    let maxActive = 0;
    const q = createPrefWriteQueue(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
    });

    for (let i = 0; i < 5; i++) q.queue('key', String(i));
    await q.flush();

    expect(maxActive).toBe(1);
  });

  it('flush covers writes enqueued while draining', async () => {
    const writes: string[] = [];
    const q = createPrefWriteQueue(async (key) => {
      writes.push(key);
      if (key === 'a') q.queue('b', '2');
      await Promise.resolve();
    });

    q.queue('a', '1');
    await q.flush();

    expect(writes).toEqual(['a', 'b']);
  });

  it('does not wedge the queue when a write throws', async () => {
    const writes: string[] = [];
    const q = createPrefWriteQueue(async (key) => {
      if (key === 'bad') throw new Error('disk full');
      writes.push(key);
    });

    q.queue('bad', '1');
    q.queue('good', '2');
    await expect(q.flush()).resolves.toBeUndefined();
    expect(writes).toEqual(['good']);
  });

  it('resolves flush immediately when nothing is queued', async () => {
    const q = createPrefWriteQueue(async () => {});
    await expect(q.flush()).resolves.toBeUndefined();
  });
});
