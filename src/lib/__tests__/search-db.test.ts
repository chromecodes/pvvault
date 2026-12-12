/**
 * Search-index integration tests, written from PLAN.md Update 5 — NOT from
 * the previous test suite. These run the REAL openDb → migrate →
 * installSearchIndex path against SQLite (node:sqlite ships FTS5+trigram)
 * through a minimal faithful expo-sqlite adapter, so they cover what the
 * previous suite never did: the migration itself.
 *
 * Locked gates under test:
 *  - getDb() resolves (the v13 migration must not deadlock on getDb());
 *  - FTS probe fails closed to LIKE with identical rows;
 *  - triggers keep search_fts in step with items (incl. metadata text);
 *  - the historical backfill is chunked, resumable, cancellable, and gates
 *    the FTS path until complete;
 *  - FTS and LIKE paths return identical rows;
 *  - keyset pagination walks every row exactly once, any sort, both dirs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { parseSearch } from '../search-grammar';
import type { VaultItem } from '../types';

const state: {
  databases: DatabaseSync[];
  breakFts: boolean;
  /** Pause the run on the Nth backfill insert (deterministic cancel tests). */
  holdAfterFtsInserts: number | null;
  holdCount: number;
  holdReached: boolean;
  releaseHold: (() => void) | null;
} = {
  databases: [],
  breakFts: false,
  holdAfterFtsInserts: null,
  holdCount: 0,
  holdReached: false,
  releaseHold: null,
};

/** Arms a one-shot hold: the run suspends right before its Nth FTS insert. */
function holdBackfillAtNthInsert(n: number): void {
  state.holdAfterFtsInserts = n;
  state.holdCount = 0;
  state.holdReached = false;
}

function releaseBackfillHold(): void {
  state.releaseHold?.();
  state.releaseHold = null;
  state.holdAfterFtsInserts = null;
}

async function maybeHold(sql: string): Promise<void> {
  if (
    state.holdAfterFtsInserts !== null &&
    /^INSERT OR REPLACE INTO search_fts/i.test(sql) &&
    ++state.holdCount === state.holdAfterFtsInserts
  ) {
    state.holdReached = true;
    await new Promise<void>((resolve) => {
      state.releaseHold = resolve;
    });
    state.holdAfterFtsInserts = null;
  }
}

function makeAdapter(native: DatabaseSync) {
  return {
    execAsync: async (sql: string) => {
      if (state.breakFts && /fts5/i.test(sql)) throw new Error('no such module: fts5');
      native.exec(sql);
    },
    runAsync: async (sql: string, params?: (string | number)[]) => {
      await maybeHold(sql);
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

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const native = new DatabaseSync(':memory:');
    state.databases.push(native);
    return makeAdapter(native);
  },
}));

vi.mock('../crypto', () => ({
  getMasterKey: async () => new Uint8Array(32).fill(7),
  randomId: () => `rnd-${Math.random().toString(16).slice(2, 12)}`,
}));

let dbMod: typeof import('../db');
let recentMod: typeof import('../recent-searches');
let savedMod: typeof import('../saved-filters');

beforeEach(async () => {
  state.databases = [];
  state.breakFts = false;
  state.holdAfterFtsInserts = null;
  state.holdCount = 0;
  state.holdReached = false;
  state.releaseHold = null;
  resetSeq();
  vi.resetModules();
  // Dynamic imports AFTER resetModules: db-backed modules must bind to this
  // test's fresh db module instance (own dbPromise → own :memory: DB).
  dbMod = await import('../db');
  recentMod = await import('../recent-searches');
  savedMod = await import('../saved-filters');
});

afterEach(() => {
  for (const d of state.databases) {
    try {
      d.close();
    } catch {
      // already closed
    }
  }
  state.databases = [];
});

/** The single :memory: DB behind this test's module instance. */
function native(): DatabaseSync {
  expect(state.databases.length).toBeGreaterThan(0);
  return state.databases[state.databases.length - 1];
}

let seq = 0;
function resetSeq(): void {
  seq = 0;
}
function makeItem(over: Partial<VaultItem> = {}): VaultItem {
  const i = ++seq;
  return {
    id: `it${String(i).padStart(3, '0')}`,
    type: 'image',
    name: `IMG_${String(i).padStart(4, '0')}.jpg`,
    file_path: `files/it${i}`,
    thumb_path: null,
    mime: 'image/jpeg',
    ext: 'jpg',
    size: 1000 * i,
    width: 1000,
    height: 1000,
    duration_ms: null,
    date_taken: null,
    date_added: 1_700_000_000_000 + i * 1000,
    content_hash: `h${i}`,
    folder_id: null,
    meta_json: null,
    favorite: 0,
    ...over,
  };
}

async function seed(items: VaultItem[]): Promise<void> {
  for (const item of items) await dbMod.insertItem(item);
}

describe('openDb → migrate v13 (Update 5)', () => {
  it('getDb() resolves — the migration must not await getDb() while the open is pending', async () => {
    // Regression: installSearchIndex used to call setSetting → getDb(),
    // which returns the pending open promise → first launch hung forever.
    const opened = dbMod.getDb();
    await Promise.race([
      opened,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('getDb() deadlocked inside migration')), 2000)
      ),
    ]);
    await opened;
  }, 10_000);

  it('fresh install: FTS available, backfill completes, index ready', async () => {
    await dbMod.getDb();
    await dbMod.resumeSearchIndexBackfill();
    expect(await dbMod.getSetting('fts_available')).toBe('1');
    expect(await dbMod.getSetting('fts_backfill_done')).toBe('1');
    expect(await dbMod.searchIndexReady()).toBe(true);
  });

  it('FTS probe failure fails closed to LIKE — search still works', async () => {
    state.breakFts = true;
    await dbMod.getDb();
    expect(await dbMod.getSetting('fts_available')).toBe('0');
    expect(await dbMod.searchIndexReady()).toBe(false);
    await seed([makeItem({ name: 'IMG_beach.jpg' })]);
    const q = await dbMod.searchItems({ ...parse('beach') }, true);
    expect(q.items).toHaveLength(1);
  });

  it('does not leave the temp probe table behind', async () => {
    await dbMod.getDb();
    const rows = native()
      .prepare("SELECT name FROM sqlite_temp_master WHERE name LIKE 'fts5_probe'")
      .all();
    expect(rows).toHaveLength(0);
  });
});

function parse(raw: string) {
  return parseSearch(raw);
}

describe('search_fts triggers (folder + name + ext + metadata text)', () => {
  beforeEach(async () => {
    await dbMod.getDb();
  });

  it('indexes new items with folder + metadata text', async () => {
    const folder = await dbMod.createFolder('Trip', null);
    await seed([
      makeItem({
        folder_id: folder.id,
        meta_json: JSON.stringify({ exif: { make: 'Canon', model: 'EOS R5' } }),
      }),
    ]);
    const rows = native()
      .prepare("SELECT item_id FROM search_fts WHERE search_fts MATCH '\"trip\"' AND text LIKE '%Canon%'")
      .all();
    expect(rows).toHaveLength(1);
  });

  it('updates on rename / folder move (AFTER UPDATE OF …)', async () => {
    const folder = await dbMod.createFolder('Summer', null);
    await seed([makeItem({ name: 'IMG_old.jpg' })]);
    native().prepare('UPDATE items SET name = ? WHERE id = ?').run('IMG_beach.jpg', 'it001');
    native().prepare('UPDATE items SET folder_id = ? WHERE id = ?').run(folder.id, 'it001');
    const rows = native()
      .prepare("SELECT text FROM search_fts WHERE item_id = 'it001'")
      .all() as { text: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toContain('beach');
    expect(rows[0].text).toContain('Summer');
  });

  it('removes index rows when items are deleted', async () => {
    await seed([makeItem()]);
    native().prepare('DELETE FROM items WHERE id = ?').run('it001');
    const rows = native().prepare('SELECT item_id FROM search_fts WHERE item_id = ?').all('it001');
    expect(rows).toHaveLength(0);
  });

  it('reindexes when meta_json changes', async () => {
    await seed([makeItem()]);
    native()
      .prepare('UPDATE items SET meta_json = ? WHERE id = ?')
      .run(JSON.stringify({ exif: { model: 'Pixel 7' } }), 'it001');
    const rows = native()
      .prepare("SELECT item_id FROM search_fts WHERE search_fts MATCH '\"pixel\"'")
      .all();
    expect(rows).toHaveLength(1);
  });
});

describe('chunked, resumable backfill (device-safety rule)', () => {
  beforeEach(async () => {
    await dbMod.getDb();
  });

  it('re-drains an interrupted backfill and marks it done', async () => {
    await seed(Array.from({ length: 7 }, () => makeItem()));
    // Simulate a kill mid-backfill: index empty, cursor reset, not done.
    native().exec('DELETE FROM search_fts');
    await dbMod.setSetting('fts_backfill_rowid', '0');
    await dbMod.setSetting('fts_backfill_done', '0');
    expect(await dbMod.searchIndexReady()).toBe(false);

    await dbMod.resumeSearchIndexBackfill();

    expect(await dbMod.getSetting('fts_backfill_done')).toBe('1');
    expect(await dbMod.searchIndexReady()).toBe(true);
    const count = native().prepare('SELECT count(*) AS n FROM search_fts').get() as { n: number };
    expect(count.n).toBe(7);
  });

  it('queries stay correct while the backfill is incomplete (LIKE gate)', async () => {
    await seed([makeItem({ name: 'IMG_beach.jpg' }), makeItem({ name: 'VID_pool.mp4' })]);
    native().exec('DELETE FROM search_fts');
    await dbMod.setSetting('fts_backfill_done', '0');

    // Caller believes FTS is on; the db layer must fail closed to LIKE and
    // still return the right rows.
    const page = await dbMod.searchItems(parse('beach'), true);
    expect(page.items.map((r) => r.name)).toEqual(['IMG_beach.jpg']);
  });

  it('a cancelled run leaves the done flag unset; the next resume completes', async () => {
    // 450 items = 3 batches of 200 — enough that the run is still mid-flight
    // when the cancel lands (5 items would drain in one batch).
    await seed(Array.from({ length: 450 }, () => makeItem()));
    native().exec('DELETE FROM search_fts');
    await dbMod.setSetting('fts_backfill_rowid', '0');
    await dbMod.setSetting('fts_backfill_done', '0');

    // Deterministic: suspend the run before its first FTS insert, cancel,
    // then release so batch 1 commits and the loop exits at the boundary.
    holdBackfillAtNthInsert(1);
    const run = dbMod.resumeSearchIndexBackfill();
    await vi.waitFor(() => expect(state.holdReached).toBe(true));
    dbMod.cancelSearchIndexBackfill();
    releaseBackfillHold();
    await run;

    // Stopped mid-backfill: done unset, cursor persisted, no half batch.
    expect(await dbMod.getSetting('fts_backfill_done')).toBe('0');
    const indexed = (native().prepare('SELECT count(*) AS n FROM search_fts').get() as { n: number }).n;
    expect(indexed).toBeGreaterThanOrEqual(200);
    expect(indexed).toBeLessThan(450);
    expect(indexed % 200).toBe(0); // batch boundary — never a half-written batch
    expect(Number(await dbMod.getSetting('fts_backfill_rowid'))).toBeGreaterThan(0);
    expect(await dbMod.searchIndexReady()).toBe(false);

    // The next resume picks up from the persisted cursor and finishes.
    await dbMod.resumeSearchIndexBackfill();
    expect(await dbMod.getSetting('fts_backfill_done')).toBe('1');
    const final = (native().prepare('SELECT count(*) AS n FROM search_fts').get() as { n: number }).n;
    expect(final).toBe(450);
  });

  it('rebuildSearchIndex() re-derives the index from items (drift recovery)', async () => {
    const a = makeItem({ name: 'IMG_beach.jpg' });
    const b = makeItem({ name: 'IMG_city.jpg' });
    await seed([a, b]);
    // Corrupt: lose one row, inject a bogus one.
    native().exec("DELETE FROM search_fts WHERE text LIKE '%beach%'");
    native().exec("INSERT INTO search_fts(item_id, text) VALUES ('bogus', 'zzz')");

    await dbMod.rebuildSearchIndex();

    const rows = native().prepare('SELECT item_id FROM search_fts ORDER BY item_id').all() as {
      item_id: string;
    }[];
    expect(rows.map((r) => r.item_id)).toEqual([a.id, b.id].sort());
    expect(await dbMod.getSetting('fts_backfill_done')).toBe('1');
  });
});

describe('FTS and LIKE paths return identical rows (PLAN gate)', () => {
  beforeEach(async () => {
    await dbMod.getDb();
    const trip = await dbMod.createFolder('Trip', null);
    const home = await dbMod.createFolder('Home', null);
    await seed([
      makeItem({ name: 'IMG_beach.jpg', folder_id: trip.id }),
      makeItem({ name: 'VID_pool party.mp4', type: 'video', ext: 'mp4', folder_id: home.id }),
      makeItem({
        name: 'IMG_cam.jpg',
        meta_json: JSON.stringify({ exif: { make: 'Canon', model: 'EOS R5' } }),
      }),
      makeItem({ name: '曲写真.png', ext: 'png', mime: 'image/png' }),
      makeItem({ name: 'a%b.jpg' }),
      makeItem({ name: 'IMG_beachball.png', ext: 'png' }),
    ]);
    await dbMod.resumeSearchIndexBackfill();
  });

  const queries = ['beach', 'pool', 'canon', 'eos r5', '曲写', 'a%', 'trip', 'IMG_', 'ball', 'nomatch'];
  it.each(queries)('query %j → same ids on both paths', async (raw) => {
    const fts = await dbMod.searchItems(parse(raw), true);
    const like = await dbMod.searchItems(parse(raw), false);
    expect(fts.items.map((r) => r.id)).toEqual(like.items.map((r) => r.id));
  });

  it('metadata is searchable as free text (tier 2, both paths)', async () => {
    const fts = await dbMod.searchItems(parse('canon'), true);
    expect(fts.items.map((r) => r.name)).toEqual(['IMG_cam.jpg']);
  });

  it('camera: token is scoped to metadata only (never the file name)', async () => {
    const page = await dbMod.searchItems(parse('camera:canon'), true);
    expect(page.items.map((r) => r.name)).toEqual(['IMG_cam.jpg']);
    const none = await dbMod.searchItems(parse('camera:nomatch'), true);
    expect(none.items).toHaveLength(0);
  });

  it('resolution bounds filter on width×height', async () => {
    await seed([makeItem({ name: 'IMG_big.jpg', width: 5000, height: 4000 })]); // 20 MP
    const over = await dbMod.searchItems(parse('>12mp'), true);
    expect(over.items.map((r) => r.name)).toEqual(['IMG_big.jpg']);
    const under = await dbMod.searchItems(parse('>12mp'), false);
    expect(under.items.map((r) => r.id)).toEqual(over.items.map((r) => r.id));
    // Exactly 12 MP (1000×1000 items) is excluded by an exclusive >12mp.
    const exact = await dbMod.searchItems(parse('>=1mp'), true);
    expect(exact.items.length).toBe(7); // 6 seeded + IMG_big
  });
});

describe('keyset pagination (PLAN gate: full walk, no dups/misses)', () => {
  beforeEach(async () => {
    await dbMod.getDb();
    const items = Array.from({ length: 25 }, (_, k) =>
      makeItem({
        size: (25 - k) * 100,
        date_taken: k % 3 === 0 ? null : 1_600_000_000_000 + k * 60_000,
      })
    );
    await seed(items);
  });

  const sorts = [
    ['dateAdded', 'desc'],
    ['dateAdded', 'asc'],
    ['name', 'asc'],
    ['name', 'desc'],
    ['size', 'desc'],
    ['size', 'asc'],
    ['dateTaken', 'desc'],
    ['dateTaken', 'asc'],
  ] as const;

  it.each(sorts)('walk %s %s covers every item exactly once', async (field, dir) => {
    const seen: string[] = [];
    let cursor: { value: string | number; id: string } | null = null;
    for (let page = 0; page < 10; page++) {
      const result = await dbMod.searchItems(parse(''), true, {
        sortField: field as 'dateAdded',
        sortDir: dir as 'desc',
        cursor,
        limit: 10,
      });
      seen.push(...result.items.map((r) => r.id));
      cursor = result.nextCursor;
      if (cursor === null) break;
    }
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  it('page 2 continues exactly where page 1 ended', async () => {
    const page1 = await dbMod.searchItems(parse(''), true, { sortField: 'size', sortDir: 'desc', limit: 10 });
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await dbMod.searchItems(parse(''), true, {
      sortField: 'size',
      sortDir: 'desc',
      cursor: page1.nextCursor,
      limit: 10,
    });
    const overlap = page2.items.filter((r) => page1.items.some((p) => p.id === r.id));
    expect(overlap).toHaveLength(0);
    const sizes1 = page1.items.map((r) => r.size);
    const sizes2 = page2.items.map((r) => r.size);
    expect(Math.min(...sizes1)).toBeGreaterThanOrEqual(Math.max(...sizes2));
  });

  it('a full page yields a cursor (keyset must probe one page past the end)', async () => {
    const page = await dbMod.searchItems(parse(''), true, { limit: 25 });
    expect(page.items).toHaveLength(25);
    expect(page.nextCursor).not.toBeNull();
    const extra = await dbMod.searchItems(parse(''), true, {
      cursor: page.nextCursor,
      limit: 25,
    });
    expect(extra.items).toHaveLength(0);
    expect(extra.nextCursor).toBeNull();
  });
});

describe('encrypted-DB persistence for search state', () => {
  beforeEach(async () => {
    await dbMod.getDb();
  });

  it('recent searches: dedupe, newest first, capped at 10', async () => {
    for (const s of ['a', 'b', 'a']) await recentMod.addRecentSearch(s);
    let list = await recentMod.getRecentSearches();
    expect(list).toEqual(['a', 'b']);
    for (let i = 0; i < 12; i++) await recentMod.addRecentSearch(`q${i}`);
    list = await recentMod.getRecentSearches();
    expect(list).toHaveLength(10);
    expect(list[0]).toBe('q11');
  });

  it('saved filters: add, rename (same name overwrites), list, remove', async () => {
    await savedMod.addSavedFilter('Trip', 'folder:trip >10mb');
    await savedMod.addSavedFilter('Beach', 'beach');
    await savedMod.addSavedFilter('Trip', 'folder:trip'); // rename / overwrite
    let list = await savedMod.getSavedFilters();
    expect(list).toHaveLength(2);
    expect(list.find((f) => f.name === 'Trip')?.query).toBe('folder:trip');
    await savedMod.removeSavedFilter('Beach');
    list = await savedMod.getSavedFilters();
    expect(list.map((f) => f.name)).toEqual(['Trip']);
  });

  it('saved filters reject empty names/queries', async () => {
    await savedMod.addSavedFilter('  ', 'folder:x');
    await savedMod.addSavedFilter('Blank', '   ');
    expect(await savedMod.getSavedFilters()).toHaveLength(0);
  });

  it('a fresh module instance installs v13 with the backfill pending, then completes it', async () => {
    await seed([makeItem({ name: 'IMG_beach.jpg' })]);
    vi.resetModules();
    const db2 = await import('../db');
    await db2.getDb();
    // Fresh installs ship with the backfill pending; queries fail closed to
    // LIKE until it drains.
    expect(await db2.getSetting('fts_backfill_done')).toBe('0');
    const like = await db2.searchItems(parse('beach'), true);
    expect(like.items).toHaveLength(0); // new empty DB, not the seeded one
    await db2.resumeSearchIndexBackfill();
    expect(await db2.getSetting('fts_backfill_done')).toBe('1');
    expect(await db2.searchIndexReady()).toBe(true);
  });
});
