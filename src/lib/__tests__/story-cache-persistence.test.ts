/**
 * DB v15 round-trips: the persisted story build cache, chunked id rehydration,
 * orphan pruning, and derived-state clearing. Like the favorites test, this
 * runs the real db.ts against file-backed SQLite (node:sqlite) and simulates a
 * process kill between reads by abandoning handles and re-importing the module.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VaultItem } from '../types';
import { EMBEDDING_MODEL_ID, STORY_ALGO_VERSION, type StoryCacheMeta } from '../story-cache';
import { PIN_SIMILARITY } from '../story-order';

const state: { databases: DatabaseSync[]; file: string } = { databases: [], file: '' };

function makeAdapter(native: DatabaseSync) {
  return {
    execAsync: async (sql: string) => {
      native.exec(sql);
    },
    runAsync: async (sql: string, params?: unknown[]) => {
      if (params === undefined) return native.prepare(sql).run();
      return native.prepare(sql).run(...(params as never[]));
    },
    getFirstAsync: async (sql: string, params?: unknown[]) => {
      if (/^PRAGMA cipher_version/i.test(sql)) return { cipher_version: 'mock-cipher' };
      const row =
        params === undefined ? native.prepare(sql).get() : native.prepare(sql).get(...(params as never[]));
      return row ?? null;
    },
    getAllAsync: async (sql: string, params?: unknown[]) => {
      return params === undefined
        ? native.prepare(sql).all()
        : native.prepare(sql).all(...(params as never[]));
    },
    withTransactionAsync: async (fn: () => Promise<void>) => {
      native.exec('BEGIN');
      try {
        await fn();
        native.exec('COMMIT');
      } catch (e) {
        try {
          native.exec('ROLLBACK');
        } catch {
          // already rolled back
        }
        throw e;
      }
    },
  };
}

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const native = new DatabaseSync(state.file);
    state.databases.push(native);
    return makeAdapter(native);
  },
}));

vi.mock('../crypto', () => ({
  getMasterKey: async () => new Uint8Array(32).fill(7),
  randomId: () => `rnd-${Math.random().toString(16).slice(2, 12)}`,
}));

let dbMod: typeof import('../db');

beforeEach(() => {
  state.file = join(mkdtempSync(join(tmpdir(), 'pvvault-cache-')), 'pvvault.db');
  state.databases = [];
  vi.resetModules();
});

afterEach(() => {
  for (const d of state.databases) {
    try {
      d.close();
    } catch {
      // already closed / abandoned
    }
  }
  state.databases = [];
  rmSync(state.file, { force: true });
  rmSync(`${state.file}-wal`, { force: true });
  rmSync(`${state.file}-shm`, { force: true });
});

function makeItem(n: number, embedding = false): VaultItem {
  return {
    id: `it${String(n).padStart(4, '0')}`,
    type: 'image',
    name: `IMG_${String(n).padStart(4, '0')}.jpg`,
    file_path: `files/it${n}`,
    thumb_path: null,
    mime: 'image/jpeg',
    ext: 'jpg',
    size: 1000 + n,
    width: 100,
    height: 100,
    duration_ms: null,
    date_taken: null,
    date_added: 1_700_000_000_000 + n * 1000,
    content_hash: `h${n}`,
    folder_id: null,
    meta_json: null,
    favorite: 0,
    ...(embedding ? {} : {}),
  };
}

const meta = (overrides: Partial<StoryCacheMeta> = {}): StoryCacheMeta => ({
  algo: STORY_ALGO_VERSION,
  model: EMBEDDING_MODEL_ID,
  threshold: 0.85,
  pinSimilarity: PIN_SIMILARITY,
  universeDigest: 'digest-a',
  ...overrides,
});

async function relaunch(): Promise<void> {
  state.databases = [];
  vi.resetModules();
  dbMod = await import('../db');
  await dbMod.getDb();
}

describe('DB v15 migration', () => {
  it('creates the cache table and adds persisted cancel flags', async () => {
    dbMod = await import('../db');
    const db = await dbMod.getDb();

    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(version?.user_version).toBe(16);

    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'story_build_cache'"
    );
    expect(tables).toHaveLength(1);

    // 1.4.0 DB v16: per-video playback state table.
    const adjTables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'video_adjustments'"
    );
    expect(adjTables).toHaveLength(1);

    for (const table of ['import_queue', 'upscale_queue']) {
      const columns = await db.getAllAsync<{ name: string; dflt_value: string | null }>(
        `PRAGMA table_info(${table})`
      );
      const cancel = columns.find((c) => c.name === 'cancel_requested');
      expect(cancel).toBeDefined();
      expect(cancel?.dflt_value).toBe('0');
    }

    await db.runAsync(
      `INSERT INTO import_queue (id, name, src_name, status, imported, skipped, failed, created_at, updated_at)
       VALUES ('j1', 'trip.zip', 'trip.zip', 'running', 0, 0, 0, 1, 1)`
    );
    const row = await db.getFirstAsync<{ cancel_requested: number }>(
      "SELECT cancel_requested FROM import_queue WHERE id = 'j1'"
    );
    expect(row?.cancel_requested).toBe(0);
    await db.runAsync("UPDATE import_queue SET cancel_requested = 1 WHERE id = 'j1'");
    const after = await db.getFirstAsync<{ cancel_requested: number }>(
      "SELECT cancel_requested FROM import_queue WHERE id = 'j1'"
    );
    expect(after?.cancel_requested).toBe(1);
  });

  it('migrates a populated v14 database without losing queue rows', async () => {
    const native = new DatabaseSync(state.file);
    native.exec(`
      CREATE TABLE import_queue (id TEXT PRIMARY KEY NOT NULL, status TEXT NOT NULL);
      CREATE TABLE upscale_queue (id TEXT PRIMARY KEY NOT NULL, status TEXT NOT NULL);
      INSERT INTO import_queue (id, status) VALUES ('legacy-import', 'queued');
      INSERT INTO upscale_queue (id, status) VALUES ('legacy-upscale', 'running');
      PRAGMA user_version = 14;
    `);
    native.close();

    dbMod = await import('../db');
    const db = await dbMod.getDb();

    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(version?.user_version).toBe(16);

    for (const table of ['import_queue', 'upscale_queue']) {
      const columns = await db.getAllAsync<{ name: string; dflt_value: string | null }>(
        `PRAGMA table_info(${table})`
      );
      expect(columns.find((c) => c.name === 'cancel_requested')?.dflt_value).toBe('0');
    }
    expect(
      await db.getFirstAsync<{ status: string; cancel_requested: number }>(
        "SELECT status, cancel_requested FROM import_queue WHERE id = 'legacy-import'"
      )
    ).toEqual({ status: 'queued', cancel_requested: 0 });
    expect(
      await db.getFirstAsync<{ status: string; cancel_requested: number }>(
        "SELECT status, cancel_requested FROM upscale_queue WHERE id = 'legacy-upscale'"
      )
    ).toEqual({ status: 'running', cancel_requested: 0 });
  });
});

describe('story build cache', () => {
  it('round-trips metadata and payload across a kill', async () => {
    dbMod = await import('../db');
    const payload = '{"v":1,"stories":[],"pending":[],"nextTitle":1,"builtVideoKeys":{},"known":[],"builtAt":1}';
    await dbMod.setStoryBuildCache(meta(), payload);
    expect(await dbMod.getStoryBuildCache()).toMatchObject({
      meta: meta(),
      payloadJson: payload,
    });

    await relaunch();

    const row = await dbMod.getStoryBuildCache();
    expect(row?.meta).toEqual(meta());
    expect(row?.payloadJson).toBe(payload);
    expect(row?.updatedAt).toBeGreaterThan(0);
  });

  it('keeps a single row and replaces stale meta', async () => {
    dbMod = await import('../db');
    await dbMod.setStoryBuildCache(meta(), 'old');
    await dbMod.setStoryBuildCache(meta({ universeDigest: 'digest-b', threshold: 0.9 }), 'new');

    expect((await dbMod.getStoryBuildCache())?.payloadJson).toBe('new');
    expect((await dbMod.getStoryBuildCache())?.meta).toMatchObject({
      universeDigest: 'digest-b',
      threshold: 0.9,
    });

    const db = await dbMod.getDb();
    const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM story_build_cache');
    expect(count?.n).toBe(1);
  });

  it('writes pins/orders and the payload atomically', async () => {
    dbMod = await import('../db');
    await dbMod.saveStoryBuildCache({
      meta: meta(),
      payloadJson: 'payload',
      pins: [{ key: 's1', ids: ['a', 'b'] }],
      orders: [{ key: 's1', ids: ['b', 'a', 'c'] }],
    });
    expect(await dbMod.getStoryPins('s1')).toEqual(['a', 'b']);
    expect(await dbMod.getSavedStoryOrder('s1')).toEqual(['b', 'a', 'c']);
    expect((await dbMod.getStoryBuildCache())?.payloadJson).toBe('payload');
  });

  it('clears the cache on restore so one full rebuild follows', async () => {
    dbMod = await import('../db');
    await dbMod.setStoryBuildCache(meta(), 'payload');
    await dbMod.restoreBackupData({
      version: 1,
      exportedAt: 0,
      items: [],
      folders: [],
      settings: [],
      storyPins: [],
      storyOrders: [],
    });
    expect(await dbMod.getStoryBuildCache()).toBeNull();
  });
});

describe('chunked rehydration', () => {
  it('returns more ids than a single SQL chunk allows', async () => {
    dbMod = await import('../db');
    const ids = Array.from({ length: 501 }, (_, i) => `it${String(i + 1).padStart(4, '0')}`);
    for (let i = 0; i < 501; i++) {
      await dbMod.insertItem(makeItem(i + 1, true));
      await dbMod.setEmbedding(ids[i], new Float32Array([1, i]));
    }

    const rows = await dbMod.listItemsByIds([...ids, 'missing']);
    expect(rows).toHaveLength(501);
    expect(new Set(rows.map((r) => r.id))).toEqual(new Set(ids));

    const embeddings = await dbMod.getImageEmbeddingsByIds([ids[0], ids[499], 'missing']);
    expect(embeddings.map((e) => e.id).sort()).toEqual([ids[0], ids[499]].sort());

    const embeddedIds = await dbMod.getImageEmbeddingIds();
    expect(embeddedIds).toEqual([...ids].sort());
    expect(await dbMod.getImageEmbeddingCoverage()).toEqual({ total: 501, embedded: 501 });
  });

  it('handles empty inputs without a query', async () => {
    dbMod = await import('../db');
    expect(await dbMod.listItemsByIds([])).toEqual([]);
    expect(await dbMod.getImageEmbeddingsByIds([])).toEqual([]);
  });
});

describe('pruning and derived-state wipe', () => {
  it('deletes only pin/order rows whose story is gone', async () => {
    dbMod = await import('../db');
    await dbMod.setStoryPins('s1', ['a']);
    await dbMod.setStoryPins('s2', ['b']);
    await dbMod.saveStoryOrder('s1', ['a', 'b']);
    await dbMod.saveStoryOrder('s3', ['c', 'd']);

    const removed = await dbMod.pruneStoryRows(['s1']);
    expect(removed).toBe(2);
    expect(await dbMod.getStoryPins('s1')).toEqual(['a']);
    expect(await dbMod.getStoryPins('s2')).toEqual([]);
    expect(await dbMod.getSavedStoryOrder('s1')).toEqual(['a', 'b']);
    expect(await dbMod.getSavedStoryOrder('s3')).toBeNull();
  });

  it('clears the cache and both queues on a vault wipe', async () => {
    dbMod = await import('../db');
    await dbMod.setStoryBuildCache(meta(), 'payload');
    const db = await dbMod.getDb();
    await db.runAsync(
      `INSERT INTO import_queue (id, name, src_name, status, imported, skipped, failed, created_at, updated_at)
       VALUES ('j1', 'a.zip', 'a.zip', 'queued', 0, 0, 0, 1, 1)`
    );
    await db.runAsync("INSERT INTO import_queue_entries (job_id, path) VALUES ('j1', 'x.jpg')");
    await db.runAsync(
      `INSERT INTO upscale_queue (id, item_id, src_name, scale, status, tiles_done, tiles_total, created_at, updated_at)
       VALUES ('u1', 'it1', 'a.jpg', 2, 'queued', 0, 0, 1, 1)`
    );

    await dbMod.clearDerivedState();

    expect(await dbMod.getStoryBuildCache()).toBeNull();
    for (const table of ['import_queue', 'import_queue_entries', 'upscale_queue']) {
      const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
      expect(row?.n).toBe(0);
    }
  });
});
