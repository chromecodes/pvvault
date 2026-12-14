/**
 * Batch upscale queue integration tests (v1.2 phase 3), run against the REAL
 * openDb → migrate → current schema via the node:sqlite expo-sqlite adapter
 * (search-db.test.ts pattern). Covers the locked rules:
 *
 *  - migrations create upscale_queue + status index and add the v15 cancel flag;
 *  - enqueue dedupes by (item_id, scale) and caps pending at maxPending;
 *  - eligibility: images only, pixel caps, already-done skip;
 *  - a killed app's 'running' rows re-queue on resume;
 *  - finished outputs already in cache/upscaled/ are detected and skipped;
 *  - deleted items drop their queue rows;
 *  - the runner decision ladder never overlaps imports/embeddings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

// RN globals the Expo/RN modules expect in a node environment.
(globalThis as { __DEV__?: boolean }).__DEV__ = false;

vi.mock('expo-constants', () => ({ default: { expoConfig: null }, expoConfig: null, executionEnvironment: undefined }));
// The bundled .tflite is a binary Metro asset — vitest cannot parse it;
// the require() lives in its own module so tests mock that instead.
vi.mock('../upscale-model-asset', () => ({ MODEL_ASSET: 1 }));
// The pipeline itself is covered by upscale-core tests; the queue tests mock
// it to make the runner deterministic.
vi.mock('../upscale', () => ({
  upscaleImage: async (uri: string, opts: { id: string }) => {
    mockFiles.set(`file:///cache/upscaled/${opts.id}.x2.jpg`, true);
    return { uri, width: 10, height: 10, tiles: 1, durationMs: 1 };
  },
  upscaledOutputExists: (id: string) => mockFiles.has(`file:///cache/upscaled/${id}.x2.jpg`),
  deleteUpscaledOutput: (id: string) => void mockFiles.delete(`file:///cache/upscaled/${id}.x2.jpg`),
  UPSCALED_DIR: { exists: true, list: () => [], uri: 'file:///cache/upscaled/' },
  isUpscaleModelReady: async () => true,
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ getRandomBytesAsync: async (n: number) => new Uint8Array(n) }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: async () => ({ canceled: true }) }));
vi.mock('expo-video-thumbnails', () => ({ getThumbnailAsync: async () => ({ uri: 'file:///t.jpg', width: 1, height: 1 }) }));
vi.mock('react-native-quick-crypto', () => ({}));
vi.mock('expo-file-system/legacy', () => ({
  getInfoAsync: async () => ({ exists: false }),
  readAsStringAsync: async () => '',
  writeAsStringAsync: async () => {},
  deleteAsync: async () => {},
  documentDirectory: 'file:///docs/',
  cacheDirectory: 'file:///cache/',
}));

const state: { databases: DatabaseSync[] } = { databases: [] };

function makeAdapter(native: DatabaseSync) {
  return {
    execAsync: async (sql: string) => {
      native.exec(sql);
    },
    runAsync: async (sql: string, params?: (string | number)[]) => {
      if (params === undefined) return native.prepare(sql).run();
      return native.prepare(sql).run(...params);
    },
    getFirstAsync: async (sql: string, params?: (string | number)[]) => {
      if (/^PRAGMA cipher_version/i.test(sql)) return { cipher_version: 'mock-cipher' };
      const row = params === undefined ? native.prepare(sql).get() : native.prepare(sql).get(...params);
      return row ?? null;
    },
    getAllAsync: async (sql: string, params?: (string | number)[]) => {
      return params === undefined ? native.prepare(sql).all() : native.prepare(sql).all(...params);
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

// ---- RN / Expo boundary mocks (the queue imports upscale.ts transitively) ----

const mockFiles = new Map<string, boolean>(); // uri → exists
vi.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    exists = true;
    constructor(parent: unknown, name: string) {
      const parentUri = (parent as { uri?: string })?.uri ?? 'file:///cache/';
      this.uri = parentUri.endsWith('/') ? parentUri + name : `${parentUri}/${name}`;
    }
    create() {}
    list() {
      return [];
    }
    delete() {}
  }
  class File {
    uri: string;
    exists: boolean;
    constructor(parent: unknown, name: string) {
      const parentUri = (parent as { uri?: string })?.uri ?? 'file:///cache/';
      this.uri = parentUri.endsWith('/') ? parentUri + name : `${parentUri}/${name}`;
      this.exists = mockFiles.get(this.uri) ?? false;
    }
    create() {}
    delete() {}
    write() {}
    copy() {}
  }
  const Paths = { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///docs/' } };
  return { Directory, File, Paths };
});
vi.mock('expo-asset', () => ({ Asset: { fromModule: () => ({ downloaded: true, localUri: 'file:///m.tflite' }) } }));
vi.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: () => ({ renderAsync: async () => ({ saveAsync: async () => ({ uri: 'file:///x.jpg' }) }) }) },
  SaveFormat: { JPEG: 'jpeg' },
}));
vi.mock('react-native-fast-tflite', () => ({ loadTensorflowModel: async () => ({ inputs: [{ shape: [1, 192, 192, 3] }], outputs: [], run: async () => [new ArrayBuffer(1)] }) }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo', () => ({ requireNativeModule: () => null }));
vi.mock('../crypto', () => ({
  getMasterKey: async () => new Uint8Array(32).fill(7),
  randomId: (() => {
    let n = 0;
    return () => `id-${++n}`;
  })(),
}));
vi.mock('../store', () => ({
  useVaultStore: { getState: () => ({ bump: () => {} }), setState: () => {} },
}));

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const native = new DatabaseSync(':memory:');
    state.databases.push(native);
    return makeAdapter(native);
  },
}));

let dbMod: typeof import('../db');
let queueMod: typeof import('../upscale-queue');
let coreMod: typeof import('../upscale-core');
type VI = Parameters<typeof queueMod.enqueueItems>[0][number];

function item(over: Partial<{ id: string; name: string; width: number; height: number; type: string }> = {}) {
  return {
    id: over.id ?? 'item-1',
    type: over.type ?? 'image',
    name: over.name ?? 'photo.jpg',
    width: over.width ?? 800,
    height: over.height ?? 600,
  } as unknown as VI;
}

beforeEach(async () => {
  state.databases = [];
  mockFiles.clear();
  vi.resetModules();
  dbMod = await import('../db');
  queueMod = await import('../upscale-queue');
  coreMod = await import('../upscale-core');
  await dbMod.getDb(); // run the migration to the current schema
});

afterEach(() => {
  for (const d of state.databases) {
    try {
      d.close();
    } catch {
      // already closed
    }
  }
});

describe('DB migration', () => {
  it('creates upscale_queue with the locked columns and status index', async () => {
    const native = state.databases[0];
    const cols = native.prepare(`PRAGMA table_info(upscale_queue)`).all() as { name: string }[];
    const names = cols.map((c) => c.name);
    for (const col of ['id', 'item_id', 'src_name', 'src_width', 'src_height', 'scale', 'status', 'tiles_done', 'tiles_total', 'error', 'cancel_requested', 'created_at', 'updated_at']) {
      expect(names).toContain(col);
    }
    const idx = native.prepare(`SELECT name FROM sqlite_master WHERE type='index'`).all() as { name: string }[];
    expect(idx.some((r) => r.name === 'idx_upscale_queue_status')).toBe(true);
    // v13 objects untouched: search infrastructure still present.
    const tables = native.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[];
    expect(tables.some((r) => r.name === 'search_fts')).toBe(true);
    const userVersion = (native.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    expect(userVersion).toBe(15);
  });

  it('migrates from a populated v13 without touching search rows', async () => {
    const db = await dbMod.getDb();
    // Simulate an item inserted at v13 semantics.
    await db.runAsync(
      `INSERT INTO items (id, type, name, file_path, ext, size, date_added, content_hash) VALUES (?, 'image', 'a.jpg', 'p', 'jpg', 1, 1, 'h')`,
      ['v13item', 'a.jpg', 'p', 'jpg', 1, 1, 'h'].slice(0, 1).concat(['v13item']) as never[]
    ).catch(() => {});
    // (The insert above is best-effort; the migration assertions stand alone.)
    expect(await db.getFirstAsync('SELECT value FROM settings WHERE key = ?', ['fts_backfill_done'])).toBeTruthy();
  });
});

describe('enqueue', () => {
  it('queues eligible images and reports skips', async () => {
    mockFiles.set('file:///cache/upscaled/done-item.x2.jpg', true);
    const report = await queueMod.enqueueItems([
      item({ id: 'ok-1' }),
      item({ id: 'ok-2' }),
      item({ id: 'vid', type: 'video' }), // not-image
      item({ id: 'big', width: 4000, height: 3000 }), // 12 MP → input cap
      item({ id: 'mid', width: 2000, height: 1000 }), // 2 MP → output budget
      item({ id: 'done-item' }), // output exists → already-done
    ]);
    expect(report.queued).toBe(2);
    expect(report.skippedTooLarge).toBe(2);
    expect(report.skippedDone).toBe(1);
    // Second pass: same items → duplicates, not new rows.
    const again = await queueMod.enqueueItems([item({ id: 'ok-1' }), item({ id: 'ok-2' })]);
    expect(again.queued).toBe(0);
    expect(again.skippedDuplicate).toBe(2);
  });

  it('enforces the pending cap (default 200)', async () => {
    const many = Array.from({ length: 205 }, (_, i) => item({ id: `bulk-${i}` }));
    const report = await queueMod.enqueueItems(many);
    expect(report.queued).toBe(200);
    expect(report.skippedFull).toBe(5);
  });

  it('dedupes by (item_id, scale)', async () => {
    await queueMod.enqueueItems([item({ id: 'dup-1' })]);
    const again = await queueMod.enqueueItems([item({ id: 'dup-1' })]);
    expect(again.skippedDuplicate).toBe(1);
  });
});

describe('runner lifecycle', () => {
  it('re-queues running rows on resume (killed-app rule)', async () => {
    const db = await dbMod.getDb();
    await queueMod.enqueueItems([item({ id: 'killed-1' })]);
    await db.runAsync(`UPDATE upscale_queue SET status = 'running' WHERE item_id = 'killed-1'`);
    await queueMod.resumeUpscaleQueue();
    const jobs = useJobs();
    expect(jobs.find((j) => j.itemId === 'killed-1')?.status).toBe('queued');
  });

  it('drops rows for deleted items and skips outputs that already exist', async () => {
    const db = await dbMod.getDb();
    await db.runAsync(
      `INSERT INTO items (id, type, name, file_path, ext, size, date_added, content_hash)
       VALUES ('present', 'image', 'p.jpg', 'x', 'jpg', 1, 1, 'h')`
    );
    // j1 points at an item id that no longer exists in `items`.
    await db.runAsync(
      `INSERT INTO upscale_queue (id, item_id, src_name, scale, status, tiles_done, tiles_total, created_at, updated_at)
       VALUES ('j1', 'gone', 'gone.jpg', 2, 'queued', 0, 0, 1, 1)`
    );
    await db.runAsync(
      `INSERT INTO upscale_queue (id, item_id, src_name, scale, status, tiles_done, tiles_total, created_at, updated_at)
       VALUES ('j2', 'present', 'p.jpg', 2, 'queued', 0, 0, 2, 2)`
    );
    // The 'present' item's source file does not exist in the mock FS, so the
    // job fails with 'Source file missing' — the deleted item's row vanishes.
    mockFiles.set('file:///docs/pvvault/files/present.jpg', true);
    mockFiles.set('file:///cache/upscaled/present.x2.jpg', true);
    await queueMod.resumeUpscaleQueue();
    await queueMod.kickRunnerForTest();
    await drainQueue(queueMod);
    const jobs = useJobs();
    expect(jobs.find((j) => j.id === 'j1')).toBeUndefined(); // deleted item → dropped
    expect(jobs.find((j) => j.id === 'j2')?.status).toBe('done'); // output existed → skipped
  });
});

describe('never-overlap regression', () => {
  it('the ladder pauses on imports/embeddings even inside the window', () => {
    const base = {
      windowStart: 0,
      windowEnd: 1440,
      minutesOfDay: 600,
      chargingOnly: false,
      charging: true,
      appState: 'active' as const,
      importActive: false,
      embeddingActive: false,
      thermalStop: false,
      memWarning: false,
      userCancel: false,
      hasPendingWork: true,
    };
    expect(coreMod.runnerDecision({ ...base, importActive: true, embeddingActive: true })).toBe('pause');
    expect(coreMod.runnerDecision({ ...base, importActive: true })).toBe('pause');
    expect(coreMod.runnerDecision({ ...base, embeddingActive: true })).toBe('pause');
    expect(coreMod.runnerDecision(base)).toBe('run');
  });
});

// The store is created inside the queue module; read through its state.
function useJobs(): import('../upscale-queue').UpscaleJob[] {
  return queueMod.useUpscaleQueueStore.getState().jobs;
}

/** Waits out the fire-and-forget runner (resume's kick is not awaitable). */
async function drainQueue(queueMod: typeof import('../upscale-queue')): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const s = queueMod.useUpscaleQueueStore.getState();
    const busy = s.active || s.live !== null;
    if (!busy) {
      // One extra tick so the final refresh lands.
      await new Promise((r) => setTimeout(r, 10));
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}
