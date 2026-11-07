import * as SQLite from 'expo-sqlite';
import { getMasterKey, randomId } from './crypto';
import type { Folder, MediaType, SortDir, SortField, VaultItem } from './types';

/**
 * Encrypted metadata database.
 * SQLCipher is compiled in via the expo-sqlite config plugin (useSQLCipher).
 * The DB key is the vault master key (hex) — hardware Keystore protects it.
 */

const DB_NAME = 'pvvault.db';
const DB_VERSION = 6;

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
  if (current < 3) {
    // Folders: nested tree; items.file_id null = unfiled
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        parent_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);
      ALTER TABLE items ADD COLUMN folder_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_items_folder ON items(folder_id);
    `);
  }
  if (current < 5) {
    // Stories: user-pinned reference frames per story (key = hash of member ids)
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS story_pins (
        key TEXT NOT NULL,
        item_id TEXT NOT NULL,
        pos INTEGER NOT NULL,
        PRIMARY KEY (key, item_id)
      );
    `);
  }
  if (current < 6) {
    // manually reordered story sequences (key = sorted-member hash, stable)
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS story_orders (
        key TEXT PRIMARY KEY NOT NULL,
        order_json TEXT NOT NULL
      );
    `);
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
  'id, type, name, file_path, thumb_path, mime, ext, size, width, height, duration_ms, date_taken, date_added, content_hash, folder_id';

export async function listItems(type: MediaType, field: SortField, dir: SortDir): Promise<VaultItem[]> {
  const db = await getDb();
  return db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLUMNS} FROM items WHERE type = ? ORDER BY ${sortSql(field, dir)}`,
    [type]
  );
}

export async function listItemsInFolder(folderId: string, field: SortField, dir: SortDir): Promise<VaultItem[]> {
  const db = await getDb();
  return db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLUMNS} FROM items WHERE folder_id = ? ORDER BY ${sortSql(field, dir)}`,
    [folderId]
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
    `INSERT INTO items (${ITEM_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      item.folder_id,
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

// ---------- folders ----------

export async function listFolders(parentId: string | null): Promise<Folder[]> {
  const db = await getDb();
  return db.getAllAsync<Folder>(
    'SELECT id, name, parent_id, created_at FROM folders WHERE parent_id IS ? ORDER BY name COLLATE NOCASE ASC',
    [parentId]
  );
}

export async function getFolder(id: string): Promise<Folder | null> {
  const db = await getDb();
  return db.getFirstAsync<Folder>(
    'SELECT id, name, parent_id, created_at FROM folders WHERE id = ?',
    [id]
  );
}

export async function createFolder(name: string, parentId: string | null): Promise<Folder> {
  const db = await getDb();
  const folder: Folder = { id: randomId(), name, parent_id: parentId, created_at: Date.now() };
  await db.runAsync(
    'INSERT INTO folders (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)',
    [folder.id, folder.name, folder.parent_id, folder.created_at]
  );
  return folder;
}

/**
 * Deletes a folder. Contents are preserved: its items become unfiled and its
 * subfolders move up to the deleted folder's parent.
 */
export async function deleteFolder(id: string): Promise<void> {
  const db = await getDb();
  const folder = await getFolder(id);
  if (!folder) return;
  const parent = folder.parent_id;
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE items SET folder_id = ? WHERE folder_id = ?', [parent, id]);
    await db.runAsync('UPDATE folders SET parent_id = ? WHERE parent_id = ?', [parent, id]);
    await db.runAsync('DELETE FROM folders WHERE id = ?', [id]);
  });
}

export async function moveItemsToFolder(ids: string[], folderId: string | null): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(', ');
  await db.runAsync(`UPDATE items SET folder_id = ? WHERE id IN (${placeholders})`, [folderId, ...ids]);
}

export async function folderItemCounts(): Promise<Map<string, number>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ folder_id: string; n: number }>(
    'SELECT folder_id, COUNT(*) AS n FROM items WHERE folder_id IS NOT NULL GROUP BY folder_id'
  );
  const map = new Map<string, number>();
  for (const r of rows) map.set(r.folder_id, r.n);
  return map;
}

/** Walks/creates a chain of folders by name under rootId; returns the final folder id. */export async function ensureFolderPath(segments: string[], rootId: string | null): Promise<string> {
  const db = await getDb();
  let parent = rootId;
  for (const name of segments) {
    const existing = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM folders WHERE name = ? AND parent_id IS ?',
      [name, parent]
    );
    if (existing) {
      parent = existing.id;
    } else {
      const id = randomId();
      await db.runAsync('INSERT INTO folders (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)', [
        id,
        name,
        parent,
        Date.now(),
      ]);
      parent = id;
    }
  }
  return parent as string;
}

// ---------- story pins ----------

export async function getStoryPins(key: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ item_id: string }>(
    'SELECT item_id FROM story_pins WHERE key = ? ORDER BY pos ASC',
    [key]
  );
  return rows.map((r) => r.item_id);
}

export async function setStoryPins(key: string, itemIds: string[]): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM story_pins WHERE key = ?', [key]);
    for (let i = 0; i < itemIds.length; i++) {
      await db.runAsync('INSERT INTO story_pins (key, item_id, pos) VALUES (?, ?, ?)', [
        key,
        itemIds[i],
        i,
      ]);
    }
  });
}

// ---------- story manual orders ----------

export async function getSavedStoryOrder(key: string): Promise<string[] | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ order_json: string }>(
    'SELECT order_json FROM story_orders WHERE key = ?',
    [key]
  );
  if (!row) return null;
  try {
    const ids = JSON.parse(row.order_json);
    return Array.isArray(ids) ? ids : null;
  } catch {
    return null;
  }
}

export async function saveStoryOrder(key: string, ids: string[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO story_orders (key, order_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET order_json = excluded.order_json',
    [key, JSON.stringify(ids)]
  );
}
