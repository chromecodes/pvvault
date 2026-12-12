/**
 * Saved filters (Update 5 phase 3) — a named filter is just a stored grammar
 * string. Persisted in the encrypted settings table (same privacy posture as
 * recent searches): never leaves the SQLCipher vault DB.
 */
import { getDb } from './db';

const KEY = 'saved_filters';
/** Upper bound keeps the picker small; the grammar string is the real data. */
const MAX_SAVED = 20;

export interface SavedFilter {
  name: string;
  /** Raw grammar string, re-parsed on use (same semantics as typing it). */
  query: string;
}

async function readAll(): Promise<SavedFilter[]> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
    KEY,
  ]);
  if (!row) return [];
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return [];
    const out: SavedFilter[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as SavedFilter).name === 'string' &&
        typeof (entry as SavedFilter).query === 'string' &&
        (entry as SavedFilter).query.trim() !== ''
      ) {
        out.push({ name: (entry as SavedFilter).name, query: (entry as SavedFilter).query });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function writeAll(list: SavedFilter[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [KEY, JSON.stringify(list)]
  );
}

export async function getSavedFilters(): Promise<SavedFilter[]> {
  return readAll();
}

/** Adds (or renames) a saved filter; newest first, capped at MAX_SAVED. */
export async function addSavedFilter(name: string, query: string): Promise<SavedFilter[]> {
  const cleanName = name.trim().slice(0, 60);
  const cleanQuery = query.trim().slice(0, 200);
  if (cleanName === '' || cleanQuery === '') return readAll();
  const list = (await readAll()).filter((f) => f.name !== cleanName);
  list.unshift({ name: cleanName, query: cleanQuery });
  const capped = list.slice(0, MAX_SAVED);
  await writeAll(capped);
  return capped;
}

export async function removeSavedFilter(name: string): Promise<SavedFilter[]> {
  const list = (await readAll()).filter((f) => f.name !== name);
  await writeAll(list);
  return list;
}
