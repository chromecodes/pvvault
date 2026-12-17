import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { IDENTITY_ADJUSTMENT, type VideoAdjustment } from '../media-core';
import type { VaultItem } from '../types';
import type { ExecuteVideoTranscodeOptions } from '../video-transcode';

const outputs = new Set<string>();
const executions: { itemId: string; adjustment: VideoAdjustment; options: ExecuteVideoTranscodeOptions }[] = [];
let executeImpl = async (item: VaultItem, _adjustment: VideoAdjustment, options: ExecuteVideoTranscodeOptions) => {
  outputs.add(item.id);
  options.onProgress?.(1);
  return `file:///derived/${item.id}.adj.mp4`;
};

vi.mock('../video-transcode', () => ({
  derivedFileFor: (item: VaultItem) => ({ uri: `file:///derived/${item.id}.adj.mp4` }),
  hasDerivedCopy: (item: VaultItem) => outputs.has(item.id),
  executeVideoTranscode: async (item: VaultItem, adjustment: VideoAdjustment, options: ExecuteVideoTranscodeOptions) => {
    executions.push({ itemId: item.id, adjustment, options });
    return executeImpl(item, adjustment, options);
  },
}));

vi.mock('../crypto', () => ({
  getMasterKey: async () => new Uint8Array(32).fill(7),
  randomId: (() => { let n = 0; return () => `job-${++n}`; })(),
}));

const state: { databases: DatabaseSync[] } = { databases: [] };

function makeAdapter(native: DatabaseSync) {
  return {
    execAsync: async (sql: string) => { native.exec(sql); },
    runAsync: async (sql: string, params?: unknown[]) => params === undefined
      ? native.prepare(sql).run()
      : native.prepare(sql).run(...(params as never[])),
    getFirstAsync: async (sql: string, params?: unknown[]) => {
      if (/^PRAGMA cipher_version/i.test(sql)) return { cipher_version: 'mock-cipher' };
      const row = params === undefined
        ? native.prepare(sql).get()
        : native.prepare(sql).get(...(params as never[]));
      return row ?? null;
    },
    getAllAsync: async (sql: string, params?: unknown[]) => params === undefined
      ? native.prepare(sql).all()
      : native.prepare(sql).all(...(params as never[])),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      native.exec('BEGIN');
      try { await fn(); native.exec('COMMIT'); }
      catch (e) { native.exec('ROLLBACK'); throw e; }
    },
  };
}

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const native = new DatabaseSync(':memory:');
    state.databases.push(native);
    return makeAdapter(native);
  },
}));

let dbMod: typeof import('../db');
let queueMod: typeof import('../video-transcode-queue');

function item(id = 'video-1', durationMs = 8_000): VaultItem {
  return {
    id,
    type: 'video',
    name: `${id}.mp4`,
    file_path: `${id}.mp4`,
    ext: 'mp4',
    size: 100,
    duration_ms: durationMs,
    date_added: 1,
    content_hash: `hash-${id}`,
  } as VaultItem;
}

async function insertItem(value = item()): Promise<void> {
  const db = await dbMod.getDb();
  await db.runAsync(
    `INSERT INTO items (id, type, name, file_path, ext, size, duration_ms, date_added, content_hash)
     VALUES (?, 'video', ?, ?, 'mp4', 100, ?, 1, ?)`,
    [value.id, value.name, value.file_path, value.duration_ms, value.content_hash],
  );
}

beforeEach(async () => {
  state.databases = [];
  outputs.clear();
  executions.length = 0;
  executeImpl = async (value, _adjustment, options) => {
    outputs.add(value.id);
    options.onProgress?.(1);
    return `file:///derived/${value.id}.adj.mp4`;
  };
  vi.resetModules();
  dbMod = await import('../db');
  queueMod = await import('../video-transcode-queue');
  await dbMod.getDb();
});

afterEach(() => {
  for (const db of state.databases) {
    try { db.close(); } catch { /* already closed */ }
  }
});

describe('video transcode DB migration', () => {
  it('creates the v17 durable queue and indexes', async () => {
    const native = state.databases[0];
    expect((native.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(17);
    const columns = native.prepare('PRAGMA table_info(video_transcode_queue)').all() as { name: string }[];
    for (const name of ['id', 'item_id', 'adjustment_json', 'start_ms', 'end_ms', 'status', 'progress', 'error', 'cancel_requested', 'created_at', 'updated_at']) {
      expect(columns.some((column) => column.name === name)).toBe(true);
    }
    const indexes = native.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as { name: string }[];
    expect(indexes.some((index) => index.name === 'idx_video_transcode_queue_status')).toBe(true);
  });
});

describe('video transcode queue', () => {
  it('persists trim and adjustment settings through completion', async () => {
    const value = item();
    await insertItem(value);
    const uri = await queueMod.transcodeVideoCopy(value, {
      ...IDENTITY_ADJUSTMENT,
      saturation: 0,
      preset: 'mono',
    }, { startMs: 1_000, endMs: 3_000 });

    expect(uri).toBe('file:///derived/video-1.adj.mp4');
    expect(executions).toHaveLength(1);
    expect(executions[0].options).toMatchObject({ startMs: 1_000, endMs: 3_000 });
    expect(executions[0].adjustment).toMatchObject({ saturation: 0, preset: 'mono' });
    expect(await queueMod.getVideoTranscodeJob(value.id)).toMatchObject({ status: 'done', progress: 1, startMs: 1_000, endMs: 3_000 });
  });

  it('dedupes an active item and never starts a second native worker', async () => {
    const value = item();
    await insertItem(value);
    let finish: (() => void) | undefined;
    executeImpl = (value, _adjustment, options) => new Promise<string>((resolve) => {
      finish = () => {
        outputs.add(value.id);
        options.onProgress?.(1);
        resolve(`file:///derived/${value.id}.adj.mp4`);
      };
    });

    const first = await queueMod.enqueueVideoTranscode(value, IDENTITY_ADJUSTMENT);
    const second = await queueMod.enqueueVideoTranscode(value, IDENTITY_ADJUSTMENT);
    expect(second.id).toBe(first.id);
    // The FIFO pump starts asynchronously after persistence; wait for the
    // native boundary rather than assuming enqueue itself executes the job.
    await vi.waitFor(() => expect(executions).toHaveLength(1));
    finish?.();
    await queueMod.kickVideoTranscodeQueueForTest();
    expect(executions).toHaveLength(1);
    expect(await queueMod.getVideoTranscodeJob(value.id)).toMatchObject({ status: 'done' });
  });

  it('requeues a crash orphan on launch and finishes it', async () => {
    const value = item();
    await insertItem(value);
    const db = await dbMod.getDb();
    await db.runAsync(
      `INSERT INTO video_transcode_queue
        (id, item_id, adjustment_json, start_ms, end_ms, status, progress, cancel_requested, created_at, updated_at)
        VALUES ('orphan', ?, ?, 0, NULL, 'running', 0, 0, 1, 1)`,
      [value.id, JSON.stringify(IDENTITY_ADJUSTMENT)],
    );

    await queueMod.resumeVideoTranscodeQueue();
    await queueMod.kickVideoTranscodeQueueForTest();
    expect(executions).toHaveLength(1);
    expect(executions[0].options.key).toBe('orphan');
    expect(await queueMod.getVideoTranscodeJob(value.id)).toMatchObject({ status: 'done', progress: 1 });
  });

  it('marks an output completed before process death done without re-encoding', async () => {
    const value = item();
    await insertItem(value);
    outputs.add(value.id);
    const db = await dbMod.getDb();
    await db.runAsync(
      `INSERT INTO video_transcode_queue
        (id, item_id, adjustment_json, start_ms, end_ms, status, progress, cancel_requested, created_at, updated_at)
        VALUES ('finished-before-kill', ?, ?, 0, NULL, 'running', 1, 0, 1, 1)`,
      [value.id, JSON.stringify(IDENTITY_ADJUSTMENT)],
    );

    await queueMod.resumeVideoTranscodeQueue();
    await queueMod.kickVideoTranscodeQueueForTest();
    expect(executions).toHaveLength(0);
    expect(await queueMod.getVideoTranscodeJob(value.id)).toMatchObject({ status: 'done', progress: 1 });
  });

  it('records native failures and rejects the caller honestly', async () => {
    const value = item();
    await insertItem(value);
    executeImpl = async () => { throw new Error('Source file missing'); };

    await expect(queueMod.transcodeVideoCopy(value, IDENTITY_ADJUSTMENT)).rejects.toThrow('Source file missing');
    expect(await queueMod.getVideoTranscodeJob(value.id)).toMatchObject({ status: 'failed', error: 'Source file missing' });
  });

  it('rejects an invalid trim before creating a job', async () => {
    const value = item();
    await insertItem(value);
    await expect(queueMod.enqueueVideoTranscode(value, IDENTITY_ADJUSTMENT, { startMs: 2_000, endMs: 1_000 }))
      .rejects.toThrow('after trim start');
    expect(await queueMod.getVideoTranscodeJob(value.id)).toBeNull();
    expect(executions).toHaveLength(0);
  });
});
