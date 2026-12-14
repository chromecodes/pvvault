/**
 * 1.2.7 capture-protection persistence:
 *  - loadPrefs fail-closed parse (missing / corrupt → protected ON)
 *  - setPreventScreenCapture round-trips through the serialized pref queue
 *  - restoreBackupData leaves the device's `preventScreenCapture` untouched
 *    while restoring every other setting (device-local security choice).
 *
 * Runs the real store.ts + db.ts against file-backed SQLite (node:sqlite
 * adapter, same pattern as favorite-persistence.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VaultBackupData } from '../types';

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
    getFirstAsync: async (sql: string, params?: (string | number)[]) => {
      if (/^PRAGMA cipher_version/i.test(sql)) return { cipher_version: 'mock-cipher' };
      const row =
        params === undefined ? native.prepare(sql).get() : native.prepare(sql).get(...params);
      return row ?? null;
    },
    getAllAsync: async (sql: string, params?: (string | number)[]) => {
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

// store.ts imports stories.ts, whose native quick-crypto import cannot load
// under node. These tests never exercise story logic, so stub the module.
vi.mock('../stories', () => ({
  buildStoriesWithCache: vi.fn(),
  storyKeyOf: vi.fn(),
  storyUniverseDigest: vi.fn(),
}));

let dbMod: typeof import('../db');
let storeMod: typeof import('../store');

beforeEach(() => {
  state.file = join(mkdtempSync(join(tmpdir(), 'pvvault-capture-')), 'pvvault.db');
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

async function getSetting(key: string): Promise<string | null> {
  const row = state.databases[0]
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

describe('capture-protection persistence', () => {
  it('missing value loads as protected ON (default)', async () => {
    dbMod = await import('../db');
    storeMod = await import('../store');
    await dbMod.getDb();
    await storeMod.loadPrefs();
    expect(storeMod.useVaultStore.getState().preventScreenCapture).toBe(true);
  });

  it("stored '0' loads as capture allowed, '1' and corrupt values as protected", async () => {
    dbMod = await import('../db');
    await dbMod.getDb();
    await dbMod.setSetting('preventScreenCapture', '0');
    storeMod = await import('../store');
    await storeMod.loadPrefs();
    expect(storeMod.useVaultStore.getState().preventScreenCapture).toBe(false);

    await dbMod.setSetting('preventScreenCapture', 'garbage');
    await storeMod.loadPrefs();
    expect(storeMod.useVaultStore.getState().preventScreenCapture).toBe(true);
  });

  it('setPreventScreenCapture persists through the pref write queue', async () => {
    dbMod = await import('../db');
    storeMod = await import('../store');
    await dbMod.getDb();

    const store = storeMod.useVaultStore;
    store.getState().setPreventScreenCapture(false);
    expect(store.getState().preventScreenCapture).toBe(false);
    await storeMod.flushPendingPrefs();
    expect(await getSetting('preventScreenCapture')).toBe('0');

    store.getState().setPreventScreenCapture(true);
    await storeMod.flushPendingPrefs();
    expect(await getSetting('preventScreenCapture')).toBe('1');
  });

  it('restore leaves the device preventScreenCapture value untouched and restores other settings', async () => {
    dbMod = await import('../db');
    storeMod = await import('../store');
    await dbMod.getDb();

    // This device chose OFF (capture allowed) and has another pref set.
    await dbMod.setSetting('preventScreenCapture', '0');
    await dbMod.setSetting('viewMode', 'grid');

    const backup: VaultBackupData = {
      version: 1,
      exportedAt: Date.now(),
      items: [],
      folders: [],
      // A weaker device (or an older backup) ships protection ON + its own
      // prefs. Restoring must adopt the other prefs but keep this device's
      // capture policy.
      settings: [
        { key: 'preventScreenCapture', value: '1' },
        { key: 'viewMode', value: 'list' },
        { key: 'appLock', value: '0' },
      ],
      storyPins: [],
      storyOrders: [],
    };
    await dbMod.restoreBackupData(backup);

    expect(await getSetting('preventScreenCapture')).toBe('0');
    expect(await getSetting('viewMode')).toBe('list');
    expect(await getSetting('appLock')).toBe('0');

    // The in-memory mirror matches the preserved device value, and the
    // native policy (already active from startup) agrees with it.
    await storeMod.loadPrefs();
    expect(storeMod.useVaultStore.getState().preventScreenCapture).toBe(false);
  });
});
