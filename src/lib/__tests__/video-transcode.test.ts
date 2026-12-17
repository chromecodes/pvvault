import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDENTITY_ADJUSTMENT } from '../media-core';
import type { VaultItem } from '../types';

const nativeOptions: Record<string, unknown>[] = [];
const native = {
  transcodeVideoAsync: async (options: Record<string, unknown>) => {
    nativeOptions.push(options);
    return '/derived/video-1.adj.mp4';
  },
  addListener: () => ({ remove: () => {} }),
};

vi.mock('expo', () => ({ requireNativeModule: () => native }));
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    exists = true;
    constructor(parent: { uri: string }, name: string) { this.uri = `${parent.uri}/${name}`; }
  },
}));
vi.mock('../vault', () => ({
  vaultDerivedDir: { uri: 'file:///derived', exists: true, create: () => {} },
  mediaFileFor: () => ({ uri: 'file:///vault/video-1.mp4', exists: true }),
}));
vi.mock('../background-keepalive', () => ({
  withKeepAlive: async (_key: string, _options: unknown, fn: () => Promise<string>) => fn(),
  updateKeepAlive: () => {},
}));
vi.mock('../memory-limiter', () => ({ waitForMemoryHeadroom: async () => {} }));

const item = { id: 'video-1', file_path: 'video-1.mp4' } as VaultItem;

beforeEach(() => {
  nativeOptions.length = 0;
});

describe('native video transcode options', () => {
  it('omits endMs for full-length exports and preserves a real trim end', async () => {
    const { executeVideoTranscode } = await import('../video-transcode');
    await executeVideoTranscode(item, IDENTITY_ADJUSTMENT, { startMs: 0, endMs: null, key: 'full' });
    expect(nativeOptions[0]).not.toHaveProperty('endMs');
    expect(nativeOptions[0]).toMatchObject({ startMs: 0, key: 'full' });

    await executeVideoTranscode(item, IDENTITY_ADJUSTMENT, { startMs: 1_000, endMs: 4_000, key: 'trim' });
    expect(nativeOptions[1]).toMatchObject({ startMs: 1_000, endMs: 4_000, key: 'trim' });
  });
});
