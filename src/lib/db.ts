import * as SQLite from 'expo-sqlite';
import { getMasterKey } from './crypto';
import type { MediaType, SortDir, SortField, VaultItem } from './types';

/**
 * Encrypted metadata database.
 * SQLCipher is compiled in via the expo-sqlite config plugin (useSQLCipher).
 * The DB key is the vault master key (hex) — hardware Keystore protects it.
 */

const DB_NAME = 'pvvault.db';
const DB_VERSION = 2;

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openDb().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

async function openDb(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
  if (!cipher) {
    throw new Error(
      'SQLCipher is not available in this build. Set useSQLCipher in the expo-sqlite config plugin and rebuild.'
    );
  }
  const keyHex = toHex(await getMasterKey());
  await db.execAsync(`PRAGMA key = '${keyHex}'`);
  // Fail fast on a wrong key: any query on an encrypted DB with a bad key throws.
  await db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master');
  await db.execAsync('PRAGMA journal_mode = WAL');
  await migrate(db);
  return db;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current >= DB_VERSION) return;

  if (current < 1) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        thumb_path TEXT,
        mime TEXT,
        ext TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        width INTEGER,
        height INTEGER,
        duration_ms INTEGER,
        date_taken INTEGER,
        date_added INTEGER NOT NULL,
        content_hash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_items_type_date ON items(type, date_added);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_items_hash ON items(content_hash);
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
    `);
  }
  if (current < 2) {
    // k-NN similarity engine: 1280-d L2-normalized float32 vectors
    await db.execAsync(`ALTER TABLE items ADD COLUMN embedding BLOB`);
  }
  await db.execAsync(`PRAGMA user_version = ${DB_VERSION}`);
}

// ---------- sorting (whitelisted, injection-safe) ----------

const SORT_SQL: Record<SortField, string> = {
  dateAdded: 'date_added',
  dateTaken: 'COALESCE(date_taken, date_added)',
  name: 'name COLLATE NOCASE',
  size: 'size',
};

export function sortSql(field: SortField, dir: SortDir): string {
  return `${SORT_SQL[field]} ${dir === 'asc' ? 'ASC' : 'DESC'}`;
}

// ---------- items ----------

const ITEM_COLUMNS =
  'id, type, name, file_path, thumb_path, mime, ext, size, width, height, duration_ms, date_taken, date_added, content_hash';

export async function listItems(type: MediaType, field: SortField, dir: SortDir): Promise<VaultItem[]> {
  const db = await getDb();
  return db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLUMNS} FROM items WHERE type = ? ORDER BY ${sortSql(field, dir)}`,
    [type]
  );
}

export async function getItem(id: string): Promise<VaultItem | null> {
  const db = await getDb();
  return db.getFirstAsync<VaultItem>(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ?`, [id]);
}

export async function findByHash(hash: string): Promise<VaultItem | null> {
  const db = await getDb();
  return db.getFirstAsync<VaultItem>(`SELECT ${ITEM_COLUMNS} FROM items WHERE content_hash = ?`, [hash]);
}

export async function insertItem(item: VaultItem): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO items (${ITEM_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      item.id,
      item.type,
      item.name,
      item.file_path,
      item.thumb_path,
      item.mime,
      item.ext,
      item.size,
      item.width,
      item.height,
      item.duration_ms,
      item.date_taken,
      item.date_added,
      item.content_hash,
    ]
  );
}

export async function deleteItemRows(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(', ');
  await db.runAsync(`DELETE FROM items WHERE id IN (${placeholders})`, ids);
}

export async function clearAllItems(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM items');
}

export interface VaultStats {
  images: number;
  videos: number;
  imageBytes: number;
  videoBytes: number;
}

export async function getStats(): Promise<VaultStats> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ type: string; n: number; bytes: number }>(
    'SELECT type, COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM items GROUP BY type'
  );
  const stats: VaultStats = { images: 0, videos: 0, imageBytes: 0, videoBytes: 0 };
  for (const r of rows) {
    if (r.type === 'image') {
      stats.images = r.n;
      stats.imageBytes = r.bytes;
    } else if (r.type === 'video') {
      stats.videos = r.n;
      stats.videoBytes = r.bytes;
    }
  }
  return stats;
}

// ---------- settings ----------

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value]
  );
}

// ---------- embeddings ----------

export async function setEmbedding(id: string, embedding: Float32Array): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE items SET embedding = ? WHERE id = ?', [
    new Uint8Array(embedding.buffer, embedding.byteOffset, embedding.byteLength),
    id,
  ]);
}

export async function getImageEmbeddings(): Promise<{ id: string; embedding: Uint8Array }[]> {
  const db = await getDb();
  return db.getAllAsync<{ id: string; embedding: Uint8Array }>(
    'SELECT id, embedding FROM items WHERE type = ? AND embedding IS NOT NULL',
    ['image']
  );
}

export async function getImageEmbeddingCoverage(): Promise<{ embedded: number; total: number }> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ total: number; embedded: number }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END) AS embedded
     FROM items WHERE type = 'image'`
  );
  return { total: row?.total ?? 0, embedded: row?.embedded ?? 0 };
}

export async function hasEmbedding(id: string): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM items WHERE id = ? AND embedding IS NOT NULL',
    [id]
  );
  return (row?.n ?? 0) > 0;
}
