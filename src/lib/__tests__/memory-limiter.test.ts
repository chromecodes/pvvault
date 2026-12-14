import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeMemoryInfo } from '../background-keepalive';
import {
  capByMemory,
  getActiveMemoryBytes,
  getLastKnownPressure,
  getMemorySnapshot,
  initMemoryLimiter,
  isMemoryPressured,
  memoryBudgetBytes,
  pressureFromSnapshot,
  resetMemoryLimiterForTest,
  runWithMemoryBudget,
  snapshotFromNative,
  unknownSnapshot,
  waitForMemoryHeadroom,
  type MemorySnapshot,
} from '../memory-limiter';

const MB = 1024 * 1024;
const GB = 1024 * MB;

const fake = vi.hoisted(() => ({
  info: null as NativeMemoryInfo | null,
  sequence: [] as (NativeMemoryInfo | null)[],
  readCalls: 0,
  delays: [] as number[],
  onDelay: null as (() => void) | null,
  warningCb: null as (() => void) | null,
  listenerCount: 0,
}));

vi.mock('../background-keepalive', () => ({
  readMemoryAsync: async () => {
    fake.readCalls += 1;
    return fake.sequence.length > 0 ? fake.sequence.shift() : fake.info;
  },
  backgroundDelay: async (ms: number) => {
    fake.delays.push(ms);
    fake.onDelay?.();
  },
}));

vi.mock('../diag-log', () => ({
  diag: { info: () => {}, warn: () => {}, error: () => {} },
}));

vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, cb: () => void) => {
      fake.listenerCount += 1;
      fake.warningCb = cb;
      return { remove: () => {} };
    },
  },
}));

function info(over: Partial<NativeMemoryInfo> = {}): NativeMemoryInfo {
  return {
    availMemBytes: 4 * GB,
    totalMemBytes: 8 * GB,
    thresholdBytes: 0,
    lowMemory: false,
    trimLevel: 0,
    importance: 100,
    nativeHeapBytes: 0,
    ...over,
  };
}

function snap(over: Partial<NativeMemoryInfo> = {}, at = 100_000): MemorySnapshot {
  return snapshotFromNative(info(over), at);
}

async function flushMicrotasks(n = 50): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

beforeEach(() => {
  resetMemoryLimiterForTest();
  fake.info = null;
  fake.sequence = [];
  fake.readCalls = 0;
  fake.delays = [];
  fake.onDelay = null;
  fake.warningCb = null;
  fake.listenerCount = 0;
});

describe('pressureFromSnapshot', () => {
  const now = 100_000;
  it('healthy snapshot is normal', () => {
    expect(pressureFromSnapshot(snap(), 0, now)).toBe('normal');
  });
  it('avail < 6% is critical, < 12% is elevated', () => {
    expect(pressureFromSnapshot(snap({ availMemBytes: Math.round(0.05 * 8 * GB) }), 0, now)).toBe('critical');
    expect(pressureFromSnapshot(snap({ availMemBytes: Math.round(0.1 * 8 * GB) }), 0, now)).toBe('elevated');
  });
  it('lowMemory and trim >= 15 are critical; trim 10 is elevated', () => {
    expect(pressureFromSnapshot(snap({ lowMemory: true }), 0, now)).toBe('critical');
    expect(pressureFromSnapshot(snap({ trimLevel: 15 }), 0, now)).toBe('critical');
    expect(pressureFromSnapshot(snap({ trimLevel: 10 }), 0, now)).toBe('elevated');
  });
  it('system threshold acts as an elevated floor', () => {
    const s = snap({ availMemBytes: 2 * GB, totalMemBytes: 16 * GB, thresholdBytes: 3 * GB });
    expect(pressureFromSnapshot(s, 0, now)).toBe('elevated');
  });
  it('recent warning boosts unknown/weak snapshots, ignored when clearly healthy or stale', () => {
    expect(pressureFromSnapshot(unknownSnapshot(now), now, now)).toBe('elevated');
    expect(pressureFromSnapshot(unknownSnapshot(now - 60_000), now - 60_000, now)).toBe('normal');
    expect(pressureFromSnapshot(snap(), now, now)).toBe('normal'); // 50% free
    expect(pressureFromSnapshot(snap({ availMemBytes: Math.round(0.2 * 8 * GB) }), now, now)).toBe('elevated');
  });
});

describe('memoryBudgetBytes / capByMemory', () => {
  it('budget clamps to [128MB, 512MB], unknown is 256MB', () => {
    expect(memoryBudgetBytes(null)).toBe(256 * MB);
    expect(memoryBudgetBytes(GB)).toBe(Math.floor(GB * 0.3));
    expect(memoryBudgetBytes(100 * MB)).toBe(128 * MB);
    expect(memoryBudgetBytes(64 * GB)).toBe(512 * MB);
  });
  it('capByMemory shrinks on small RAM, keeps hard cap when unknown/large', () => {
    expect(capByMemory(null, 10240, 12000)).toBe(12000);
    expect(capByMemory(8 * GB, 10240, 12000)).toBe(12000);
    expect(capByMemory(512 * MB, 10240, 12000)).toBe(Math.floor(Math.floor(512 * MB * 0.06) / 10240));
    expect(capByMemory(512 * MB, 100 * MB, 12000)).toBe(1000);
    expect(capByMemory(512 * MB, 0, 12000)).toBe(12000);
  });
});

describe('snapshots', () => {
  it('snapshotFromNative maps byte fields; unknownSnapshot is nulls', () => {
    const s = snapshotFromNative(info({ availMemBytes: 123, trimLevel: 10 }), 42);
    expect(s.availBytes).toBe(123);
    expect(s.trimLevel).toBe(10);
    expect(s.source).toBe('native');
    expect(s.at).toBe(42);
    const u = unknownSnapshot(7);
    expect(u.source).toBe('unknown');
    expect(u.availBytes).toBeNull();
    expect(u.totalBytes).toBeNull();
  });

  it('unknown native never pressures; snapshot is TTL-cached, force re-reads', async () => {
    fake.info = null;
    await expect(isMemoryPressured()).resolves.toBe(false);
    fake.info = info();
    resetMemoryLimiterForTest();
    const a = await getMemorySnapshot();
    const b = await getMemorySnapshot();
    expect(a.source).toBe('native');
    expect(b).toBe(a);
    const before = fake.readCalls;
    await getMemorySnapshot(true);
    expect(fake.readCalls).toBe(before + 1);
  });
});

describe('waitForMemoryHeadroom', () => {
  it('returns immediately when normal (no delays)', async () => {
    fake.info = info();
    await expect(waitForMemoryHeadroom('t', { pollMs: 1000 })).resolves.toBe(true);
    expect(fake.delays).toHaveLength(0);
  });

  it('polls until pressure clears', async () => {
    const pressured = info({ availMemBytes: Math.round(0.05 * 8 * GB) });
    fake.sequence = [pressured, pressured, info()];
    await expect(
      waitForMemoryHeadroom('embeddings', { maxWaitMs: 10_000, pollMs: 1000 })
    ).resolves.toBe(true);
    expect(fake.delays).toEqual([1000, 1000]);
  });

  it('gives up (false) after maxWaitMs of nominal polling', async () => {
    fake.info = info({ availMemBytes: Math.round(0.05 * 8 * GB) });
    await expect(
      waitForMemoryHeadroom('embeddings', { maxWaitMs: 250, pollMs: 100 })
    ).resolves.toBe(false);
    expect(fake.delays).toEqual([100, 100, 100]);
  });
});

describe('memoryWarning wiring', () => {
  it('registers once; a warning elevates last-known pressure', async () => {
    fake.info = null; // unknown snapshots: warning is the only signal
    initMemoryLimiter();
    initMemoryLimiter();
    expect(fake.listenerCount).toBe(1);
    fake.warningCb!();
    expect(getLastKnownPressure()).toBe('elevated');
    await flushMicrotasks();
    expect(getLastKnownPressure()).toBe('elevated');
  });
});

describe('runWithMemoryBudget', () => {
  it('tracks estimates during fn and releases after', async () => {
    fake.info = info();
    const result = await runWithMemoryBudget('solo', 10 * MB, async () => {
      expect(getActiveMemoryBytes()).toBe(10 * MB);
      return 'done';
    });
    expect(result).toBe('done');
    expect(getActiveMemoryBytes()).toBe(0);
  });

  it('serializes a second over-budget task until the first finishes', async () => {
    fake.info = info({ totalMemBytes: GB, availMemBytes: Math.round(0.5 * GB) });
    const budget = memoryBudgetBytes(GB);
    const est = Math.floor(budget * 0.65);
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    fake.onDelay = () => {
      if (fake.delays.length >= 2) releaseFirst();
    };
    const order: string[] = [];
    const first = runWithMemoryBudget('first', est, async () => {
      order.push('first-start');
      await firstGate;
      order.push('first-end');
      return 1;
    });
    await flushMicrotasks();
    expect(getActiveMemoryBytes()).toBe(est);
    const second = runWithMemoryBudget(
      'second',
      est,
      async () => {
        order.push('second-start');
        return 2;
      },
      { maxWaitMs: 5_000, pollMs: 100 }
    );
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
    expect(order).toEqual(['first-start', 'first-end', 'second-start']);
    expect(getActiveMemoryBytes()).toBe(0);
  });

  it('proceeds after budget-wait timeout instead of deadlocking', async () => {
    fake.info = info({ totalMemBytes: GB, availMemBytes: Math.round(0.5 * GB) });
    const est = 400 * MB; // alone exceeds the ~322MB budget
    const result = await runWithMemoryBudget(
      'big',
      est,
      async () => {
        expect(getActiveMemoryBytes()).toBe(est);
        return 'ok';
      },
      { maxWaitMs: 150, pollMs: 100 }
    );
    expect(result).toBe('ok');
    expect(fake.delays.length).toBeGreaterThanOrEqual(2);
    expect(getActiveMemoryBytes()).toBe(0);
  });
});
