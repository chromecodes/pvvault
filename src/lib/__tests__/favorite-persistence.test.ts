/**
 * Favorites persistence round-trip: toggle → "kill" the app (abandon the DB
 * handle, no clean close — like a swipe-from-recents kill) → relaunch (fresh
 * module instance, real openDb → key → WAL → migrate against the same file)
 * → the favorite must still be there.
 *
 * Runs the REAL db.ts against file-backed SQLite through the same minimal
 * expo-sqlite adapter shape used by search-db.test.ts. node:sqlite replays
 * the WAL on the second open, which is exactly the crash-recovery path a
 * device takes after a process kill.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VaultItem } from '../types';

const state: { databases: DatabaseSync[]; file: string } = { databases: [], file: '' };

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

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    // Every "launch" opens the same on-disk file — persistence across restarts.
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
  state.file = join(mkdtempSync(join(tmpdir(), 'pvvault-fav-')), 'pvvault.db');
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

let seq = 0;
function makeItem(): VaultItem {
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
  };
}

/** Simulates a process kill: handles are abandoned, never closed cleanly. */
async function killAndRelaunch(): Promise<void> {
  // Drop handles on the floor (no close()) — the WAL stays un-checkpointed.
  state.databases = [];
  vi.resetModules();
  dbMod = await import('../db');
  await dbMod.getDb(); // openDb → key → WAL → migrate, against the same file
}

describe('favorite persistence across app restarts', () => {
  it('favorite set before a kill is still set after relaunch', async () => {
    dbMod = await import('../db');
    const item = makeItem();
    await dbMod.insertItem(item);

    await dbMod.setFavorite(item.id, true);
    expect(await dbMod.countFavorites('image')).toBe(1);

    await killAndRelaunch();

    const rows = await dbMod.listItems('image', 'dateAdded', 'desc');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(item.id);
    expect(rows[0].favorite).toBe(1);
    expect(await dbMod.countFavorites('image')).toBe(1);
  });

  it('unfavorite also persists across a kill', async () => {
    dbMod = await import('../db');
    const item = makeItem();
    await dbMod.insertItem(item);
    await dbMod.setFavorite(item.id, true);
    await dbMod.setFavorite(item.id, false);

    await killAndRelaunch();

    const rows = await dbMod.listItems('image', 'dateAdded', 'desc');
    expect(rows[0].favorite).toBe(0);
    expect(await dbMod.countFavorites('image')).toBe(0);
  });
});
