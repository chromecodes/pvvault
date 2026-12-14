import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acquireKeepAlive,
  backgroundDelay,
  isKeepAliveRunning,
  releaseKeepAlive,
  resetKeepAliveForTest,
  subscribeKeepAliveStopped,
  updateKeepAlive,
  withKeepAlive,
} from '../background-keepalive';

const fake = vi.hoisted(() => {
  const calls = {
    start: [] as { title?: string; text?: string }[],
    update: [] as { title?: string; text?: string; progress?: number | null }[],
    stop: 0,
    listener: null as ((ev: { reason?: string }) => void) | null,
    available: true,
    failStart: false,
  };
  const native = {
    startAsync: async (opts: { title?: string; text?: string }) => {
      if (calls.failStart) throw new Error('background start not allowed');
      calls.start.push(opts);
      return { started: true };
    },
    updateAsync: async (opts: { title?: string; text?: string; progress?: number | null }) => {
      calls.update.push(opts);
      return { updated: true };
    },
    stopAsync: async () => {
      calls.stop += 1;
      return { stopped: true };
    },
    isRunningAsync: async () => calls.start.length > calls.stop,
    delayAsync: async () => {},
    openBatteryExemptionAsync: async () => ({ exempt: false, opened: true }),
    openNotificationSettingsAsync: async () => ({ opened: true }),
    addListener: (_event: string, cb: (ev: { reason?: string }) => void) => {
      calls.listener = cb;
      return { remove: () => {} };
    },
  };
  return { calls, native };
});

vi.mock('expo', () => ({
  requireNativeModule: () => (fake.calls.available ? fake.native : null),
}));

vi.mock('../diag-log', () => ({
  diag: { info: () => {}, warn: () => {}, error: () => {} },
}));

beforeEach(() => {
  resetKeepAliveForTest();
  fake.calls.start.length = 0;
  fake.calls.update.length = 0;
  fake.calls.stop = 0;
  fake.calls.listener = null;
  fake.calls.available = true;
  fake.calls.failStart = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('background-keepalive manager', () => {
  it('starts once for multiple holders and stops when the last releases', async () => {
    await acquireKeepAlive('import', { label: 'Importing…' });
    expect(isKeepAliveRunning()).toBe(true);
    await acquireKeepAlive('embeddings', { label: 'Indexing…' });
    expect(fake.calls.start).toHaveLength(1);

    await releaseKeepAlive('import');
    expect(fake.calls.stop).toBe(0);
    expect(isKeepAliveRunning()).toBe(true);

    await releaseKeepAlive('embeddings');
    expect(fake.calls.stop).toBe(1);
    expect(isKeepAliveRunning()).toBe(false);
  });

  it('refcounts nested acquires of the same holder', async () => {
    await acquireKeepAlive('embeddings');
    await acquireKeepAlive('embeddings');
    await releaseKeepAlive('embeddings');
    expect(fake.calls.stop).toBe(0);
    expect(isKeepAliveRunning()).toBe(true);
    await releaseKeepAlive('embeddings');
    expect(fake.calls.stop).toBe(1);
  });

  it('releasing an unheld holder is a no-op', async () => {
    await releaseKeepAlive('upscale');
    expect(fake.calls.start).toHaveLength(0);
    expect(fake.calls.stop).toBe(0);
  });

  it('is fail-soft when the native module is missing', async () => {
    fake.calls.available = false;
    await acquireKeepAlive('import');
    expect(isKeepAliveRunning()).toBe(false);
    await releaseKeepAlive('import');
    await expect(backgroundDelay(5)).resolves.toBeUndefined();
  });

  it('is fail-soft when Android refuses the service start', async () => {
    fake.calls.failStart = true;
    await expect(acquireKeepAlive('import')).resolves.toBeUndefined();
    expect(isKeepAliveRunning()).toBe(false);
    await releaseKeepAlive('import');
  });

  it('clamps progress and throttles notification updates', async () => {
    vi.useFakeTimers();
    await acquireKeepAlive('upscale', { label: 'Enhancing a.jpg', progress: 0.5 });
    expect(fake.calls.update).toHaveLength(1);
    expect(fake.calls.update[0].progress).toBe(50);

    updateKeepAlive('upscale', { label: 'Enhancing a.jpg', progress: 2.5 });
    // Inside the throttle window: nothing sent yet.
    expect(fake.calls.update).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(801);
    expect(fake.calls.update).toHaveLength(2);
    expect(fake.calls.update[1].progress).toBe(100);

    await releaseKeepAlive('upscale');
  });

  it('flips the mirror and notifies subscribers when the service stops', async () => {
    await acquireKeepAlive('import');
    const reasons: string[] = [];
    const unsubscribe = subscribeKeepAliveStopped((r) => reasons.push(r));
    expect(fake.calls.listener).toBeTypeOf('function');

    fake.calls.listener!({ reason: 'timeout' });
    expect(isKeepAliveRunning()).toBe(false);
    expect(reasons).toEqual(['timeout']);
    unsubscribe();
  });

  it('withKeepAlive releases even when the work throws', async () => {
    await expect(
      withKeepAlive('story-encode', { label: 'Building…' }, async () => {
        throw new Error('encode failed');
      })
    ).rejects.toThrow('encode failed');
    expect(fake.calls.stop).toBe(1);
    expect(isKeepAliveRunning()).toBe(false);
  });
});
