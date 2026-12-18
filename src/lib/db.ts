import * as SQLite from 'expo-sqlite';
import { getMasterKey, randomId } from './crypto';
import { SEARCH_META_CAP, type SearchQuery } from './search-grammar';
import { buildSearchSql } from './search-query';
import type { StoryCacheMeta } from './story-cache';
import type {
  DuplicateGroup,
  DuplicateSummary,
  Folder,
  MediaType,
  SortDir,
  SortField,
  VaultBackupData,
  VaultItem,
} from './types';

/**
 * Encrypted metadata database.
 * SQLCipher is compiled in via the expo-sqlite config plugin (useSQLCipher).
 * The DB key is the vault master key (hex) — hardware Keystore protects it.
 */

const DB_NAME = 'pvvault.db';
const DB_VERSION = 17;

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
  if (current < 7) {
    // extracted file metadata: EXIF + sidecar files (JSON blob)
    await db.execAsync(`ALTER TABLE items ADD COLUMN meta_json TEXT`);
  }
  if (current < 8) {
    // Duplicates are now kept on import, so the content hash must not be unique.
    // It still groups identical files for the Duplicates feature.
    await db.execAsync(`
      DROP INDEX IF EXISTS idx_items_hash;
      CREATE INDEX IF NOT EXISTS idx_items_hash ON items(content_hash);
    `);
  }
  if (current < 9) {
    // User-merged stories: members are forced into one story regardless of the
    // similarity threshold (group_id = the merged story's key).
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS story_merges (
        item_id TEXT PRIMARY KEY NOT NULL,
        group_id TEXT NOT NULL
      );
    `);
  }
  if (current < 10) {
    // Background import queue: one row per .zip archive (persisted so the queue
    // survives app restarts), plus the archive entries already imported per job
    // (so a killed import resumes without re-importing its first files).
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS import_queue (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        src_name TEXT NOT NULL,
        size_bytes INTEGER,
        folder_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        imported INTEGER NOT NULL DEFAULT 0,
        skipped INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_import_queue_status ON import_queue(status, created_at);
      CREATE TABLE IF NOT EXISTS import_queue_entries (
        job_id TEXT NOT NULL,
        path TEXT NOT NULL,
        PRIMARY KEY (job_id, path)
      );
    `);
  }
  if (current < 11) {
    // On-device diagnostics flight recorder (see src/lib/diag-log.ts).
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS diag_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        lvl TEXT NOT NULL,
        tag TEXT NOT NULL,
        msg TEXT NOT NULL,
        route TEXT,
        data TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_diag_ts ON diag_log(ts);
    `);
  }
  if (current < 12) {
    // Favorites: a single user-applied star per item, filterable in galleries.
    await db.execAsync(`
      ALTER TABLE items ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS idx_items_favorite ON items(favorite) WHERE favorite = 1;
    `);
  }
  if (current < 13) {
    // In-vault search (Update 5): FTS5 index over tier-1 metadata + the
    // optimization-backlog sort indexes. The index is derived data — a
    // rebuildSearchIndex() can always reconstruct it from `items`.
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_items_name ON items(name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_items_size ON items(size);
    `);
    await installSearchIndex(db);
  }
  if (current < 14) {
    // Scheduled batch upscaling (v1.2): one row per queued image, mirroring
    // import_queue. Snapshots (name/width/height) let the runner detect
    // deleted or changed sources without touching `items` in the hot loop.
    // Search v13 objects (search_fts, searchItems) are untouched.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS upscale_queue (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL,
        src_name TEXT NOT NULL,
        src_width INTEGER,
        src_height INTEGER,
        scale INTEGER NOT NULL DEFAULT 2,
        status TEXT NOT NULL DEFAULT 'queued',
        tiles_done INTEGER NOT NULL DEFAULT 0,
        tiles_total INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_upscale_queue_status ON upscale_queue(status, created_at);
    `);
  }
  if (current < 15) {
    // 1.2.5: persisted story build cache (derived, ids-only, excluded from
    // backups) + persisted cancel intent for both queues. `cancel_requested`
    // survives a process kill so a canceled running job cannot restart itself.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS story_build_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        algo INTEGER NOT NULL,
        model TEXT NOT NULL,
        threshold REAL NOT NULL,
        pin_similarity REAL NOT NULL,
        universe_digest TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      ALTER TABLE import_queue ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE upscale_queue ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0;
    `);
  }
  if (current < 16) {
    // 1.4.0: per-video playback state (adjustments, aspect/speed overrides,
    // resume position). Additive only; excluded from backups until the
    // backup format gains a section — old backups still restore.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS video_adjustments (
        item_id TEXT PRIMARY KEY NOT NULL,
        brightness REAL NOT NULL DEFAULT 0,
        contrast REAL NOT NULL DEFAULT 1,
        saturation REAL NOT NULL DEFAULT 1,
        warmth REAL NOT NULL DEFAULT 0,
        rotation INTEGER NOT NULL DEFAULT 0,
        flip_h INTEGER NOT NULL DEFAULT 0,
        flip_v INTEGER NOT NULL DEFAULT 0,
        fit TEXT NOT NULL DEFAULT 'original',
        fixed_ratio TEXT NOT NULL DEFAULT 'original',
        speed REAL,
        resume_ms INTEGER NOT NULL DEFAULT 0,
        preset TEXT NOT NULL DEFAULT 'none',
        updated_at INTEGER NOT NULL DEFAULT 0
      );
    `);
  }
  if (current < 17) {
    // 1.4.2: durable video transcode jobs. A process-left running row is
    // requeued by launch recovery; derived MP4s remain regenerable cache and
    // neither jobs nor outputs are part of the vault backup format.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS video_transcode_queue (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL,
        adjustment_json TEXT NOT NULL,
        start_ms INTEGER NOT NULL DEFAULT 0,
        end_ms INTEGER,
        status TEXT NOT NULL DEFAULT 'queued',
        progress REAL NOT NULL DEFAULT 0,
        error TEXT,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_transcode_queue_status
        ON video_transcode_queue(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_video_transcode_queue_item
        ON video_transcode_queue(item_id, created_at);
    `);
  }
  await db.execAsync(`PRAGMA user_version = ${DB_VERSION}`);
}

// ---------- search index (FTS5 with LIKE fallback) ----------

/**
 * The indexed text per item: folder name + file name + extension + the first
 * {@link SEARCH_META_CAP} chars of the metadata blob (Update 5 tier 2: EXIF /
 * sidecar metadata such as camera, lens, prompt — metadata only, never media
 * contents). Trigger and backfill MUST build the exact same string so the
 * incremental index and a rebuild stay interchangeable.
 */
const SEARCH_ROW_TEXT_SQL =
  "COALESCE((SELECT group_concat(name, ' ') FROM folders fo WHERE fo.id = NEW_OR_I.folder_id), '')" +
  " || ' ' || NEW_OR_I.name || ' ' || NEW_OR_I.ext || ' ' ||" +
  ` substr(COALESCE(NEW_OR_I.meta_json, ''), 1, ${SEARCH_META_CAP})`;

/**
 * Event-loop turn that does not depend on JS timers — setTimeout callbacks
 * stall while the Android activity is paused (RN 0.86), which would wedge
 * the backfill mid-pass. setImmediate is driven by the native module loop.
 */
function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

type KeepAliveModule = typeof import('./background-keepalive');
let keepAliveModule: KeepAliveModule | null | undefined;

/**
 * Lazy-loads the background keep-alive coordinator. Static import would pull
 * the `expo` package entry into every host that loads this module (unit
 * tests include it); dynamic import with a catch degrades to no background
 * hold — the backfill simply pauses in the background as it did before.
 * (Same pattern as diag-log's lazy `./db` import, in reverse.)
 */
async function loadKeepAlive(): Promise<KeepAliveModule | null> {
  if (keepAliveModule === undefined) {
    try {
      keepAliveModule = await import('./background-keepalive');
    } catch {
      keepAliveModule = null;
    }
  }
  return keepAliveModule;
}

/** Settings write on an explicit handle — MUST be used inside migrations:
 * `getDb()` still returns the pending open promise there, so the exported
 * `setSetting` (which awaits `getDb()`) would deadlock the first launch. */
async function setSettingOn(db: SQLite.SQLiteDatabase, key: string, value: string): Promise<void> {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value]
  );
}

/**
 * Creates the search FTS table + sync triggers when the SQLCipher build
 * ships FTS5, and records availability in settings. The historical backfill
 * is NOT run here (a 10k-row write must never block first paint — Update 5
 * device-safety rule); {@link resumeSearchIndexBackfill} drains it in
 * yielded chunks after launch.
 *
 * The probe creates a temporary FTS5 virtual table and drops it (expo-sqlite
 * exposes no JS-visible FTS5 flag). Fails closed: any error leaves
 * `fts_available = 0` and search uses the LIKE path — identical rows.
 */
async function installSearchIndex(db: SQLite.SQLiteDatabase): Promise<void> {
  let fts = false;
  try {
    await db.execAsync(`CREATE VIRTUAL TABLE temp.fts5_probe USING fts5(x)`);
    fts = true;
  } catch {
    fts = false;
  } finally {
    try {
      await db.execAsync(`DROP TABLE IF EXISTS temp.fts5_probe`);
    } catch {
      // temp schema cleanup is best-effort
    }
  }

  if (fts) {
    await db.execAsync(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
        item_id UNINDEXED,
        text,
        tokenize = 'trigram'
      );
    `);
    // Keep the index in step with items. Filenames are glued words; trigram
    // indexing of folder+name+ext+metadata text makes substrings findable.
    const rowText = SEARCH_ROW_TEXT_SQL.replaceAll('NEW_OR_I', 'new');
    await db.execAsync(`
      CREATE TRIGGER IF NOT EXISTS search_fts_ai AFTER INSERT ON items BEGIN
        INSERT INTO search_fts(item_id, text) VALUES (new.id, ${rowText});
      END;
      CREATE TRIGGER IF NOT EXISTS search_fts_ad AFTER DELETE ON items BEGIN
        DELETE FROM search_fts WHERE item_id = old.id;
      END;
      CREATE TRIGGER IF NOT EXISTS search_fts_au AFTER UPDATE OF name, ext, folder_id, meta_json ON items BEGIN
        DELETE FROM search_fts WHERE item_id = old.id;
        INSERT INTO search_fts(item_id, text) VALUES (new.id, ${rowText});
      END;
    `);
  }

  await setSettingOn(db, 'fts_available', fts ? '1' : '0');
  if (fts) {
    // Historical rows still need indexing — resumeSearchIndexBackfill()
    // drains them chunk-by-chunk after launch. Until it finishes,
    // searchIndexReady() is false and queries take the LIKE path, which
    // returns the same rows (the index is a pure speed upgrade).
    await setSettingOn(db, 'fts_backfill_rowid', '0');
    await setSettingOn(db, 'fts_backfill_done', '0');
  } else {
    await setSettingOn(db, 'fts_backfill_done', '1');
  }
}

/** Rowids of the search index backfill are drained in batches of this size. */
const SEARCH_BACKFILL_BATCH = 200;
let searchBackfillRunning = false;
let searchBackfillCancelled = false;

/**
 * Drains the pending FTS backfill in yielded chunks (import-queue pattern:
 * persisted rowid cursor, resumable across kills, never blocks the UI).
 * Called at launch and whenever the app returns to the foreground; a no-op
 * when the index is complete or a run is already active.
 */
export async function resumeSearchIndexBackfill(): Promise<void> {
  if (searchBackfillRunning) return;
  const db = await getDb();
  if ((await getSetting('fts_available')) !== '1') return;
  if ((await getSetting('fts_backfill_done')) === '1') return;
  searchBackfillCancelled = false;
  searchBackfillRunning = true;
  const keepAlive = await loadKeepAlive();
  try {
    // Hold the foreground service so indexing survives backgrounding (the
    // _layout cancel only fires when the service is not running).
    await keepAlive?.acquireKeepAlive('search-index', { label: 'Indexing search…' });
    let cursor = Number((await getSetting('fts_backfill_rowid')) ?? 0) || 0;
    for (;;) {
      if (searchBackfillCancelled) return;
      const rows = await db.getAllAsync<{
        rid: number;
        id: string;
        name: string;
        ext: string;
        folder_id: string | null;
        meta_json: string | null;
      }>(
        'SELECT rowid AS rid, id, name, ext, folder_id, meta_json FROM items WHERE rowid > ? ORDER BY rowid LIMIT ?',
        [cursor, SEARCH_BACKFILL_BATCH]
      );
      if (rows.length === 0) {
        await setSetting('fts_backfill_done', '1');
        return;
      }
      await db.withTransactionAsync(async () => {
        for (const r of rows) {
          const folder = r.folder_id
            ? await db.getFirstAsync<{ name: string }>('SELECT name FROM folders WHERE id = ?', [
                r.folder_id,
              ])
            : null;
          const text =
            `${folder?.name ?? ''} ${r.name} ${r.ext} ` +
            (r.meta_json ? r.meta_json.slice(0, SEARCH_META_CAP) : '');
          await db.runAsync('INSERT OR REPLACE INTO search_fts(item_id, text) VALUES (?, ?)', [
            r.id,
            text,
          ]);
        }
      });
      cursor = rows[rows.length - 1].rid;
      await setSetting('fts_backfill_rowid', String(cursor));
      keepAlive?.updateKeepAlive('search-index', { label: 'Indexing search…' });
      await yieldToUI();
    }
  } finally {
    searchBackfillRunning = false;
    await keepAlive?.releaseKeepAlive('search-index').catch(() => {});
  }
}

/**
 * Cooperative cancel for the backfill — polled at batch boundaries only,
 * so a cancelled run never leaves a half-written batch (each batch commits
 * atomically and the cursor only advances after its batch).
 */
export function cancelSearchIndexBackfill(): void {
  searchBackfillCancelled = true;
}

/**
 * Whether queries may use the FTS path: FTS5 present AND the historical
 * backfill has completed. While false, search routes text through LIKE —
 * identical rows, honest results during the backfill window.
 */
export async function searchIndexReady(): Promise<boolean> {
  return (await getSetting('fts_available')) === '1' && (await getSetting('fts_backfill_done')) === '1';
}

/**
 * Rebuilds the FTS index from the items table (the drift recovery path,
 * also the Settings maintenance action). Clears the index and re-runs the
 * same chunked, yielding backfill.
 */
export async function rebuildSearchIndex(): Promise<void> {
  const db = await getDb();
  if ((await getSetting('fts_available')) !== '1') return;
  if (searchBackfillRunning) cancelSearchIndexBackfill();
  // Wait out a concurrent run (it stops at its next batch boundary).
  while (searchBackfillRunning) await yieldToUI();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM search_fts');
  });
  await setSetting('fts_backfill_rowid', '0');
  await setSetting('fts_backfill_done', '0');
  await resumeSearchIndexBackfill();
}

// ---------- diagnostics log ----------

export interface DiagRow {
  id: number;
  ts: number;
  lvl: string;
  tag: string;
  msg: string;
  route: string | null;
  data: string | null;
}

export async function insertDiagRows(
  rows: { ts: number; lvl: string; tag: string; msg: string; route?: string; data?: Record<string, unknown> }[]
): Promise<void> {
  if (rows.length === 0) return;
  const db = await getDb();
  // Deliberately NO transaction (1.4.4): this flush runs every 3s on the
  // shared connection, and its BEGIN…COMMIT used to steal/commit other
  // features' open transactions mid-flight (measured: vault wipe failed
  // with "cannot commit - no transaction is active"). Plain inserts join
  // any ambient transaction harmlessly; a partial batch on kill just
  // loses tail entries, which a flight recorder can live with.
  for (const r of rows) {
    await db.runAsync(
      'INSERT INTO diag_log (ts, lvl, tag, msg, route, data) VALUES (?, ?, ?, ?, ?, ?)',
      [r.ts, r.lvl, r.tag, r.msg, r.route ?? null, r.data ? JSON.stringify(r.data) : null]
    );
  }
}

export async function recentDiag(limit: number): Promise<DiagRow[]> {
  const db = await getDb();
  // Newest last for chronological reading.
  return db.getAllAsync<DiagRow>(
    `SELECT id, ts, lvl, tag, msg, route, data FROM
       (SELECT * FROM diag_log ORDER BY id DESC LIMIT ?)
     ORDER BY id ASC`,
    [limit]
  );
}

export async function pruneDiag(keep: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `DELETE FROM diag_log WHERE id <= (SELECT MAX(id) FROM diag_log) - ?`,
    [keep]
  );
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
  'id, type, name, file_path, thumb_path, mime, ext, size, width, height, duration_ms, date_taken, date_added, content_hash, folder_id, meta_json, favorite';

export async function listItems(type: MediaType, field: SortField, dir: SortDir): Promise<VaultItem[]> {
  const db = await getDb();
  return db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLUMNS} FROM items WHERE type = ? ORDER BY ${sortSql(field, dir)}`,
    [type]
  );
}

/**
 * Runs a built search (from `buildSearchSql`) and returns the page plus the
 * keyset cursor for the next page (null when this page was the last).
 */
export interface SearchPage {
  items: VaultItem[];
  nextCursor: { value: string | number; id: string } | null;
}

export async function searchItems(
  q: SearchQuery,
  ftsAvailable: boolean,
  opts: Parameters<typeof buildSearchSql>[2] = {}
): Promise<SearchPage> {
  // Fail closed: unless the FTS index is fully populated (present + backfill
  // complete), text goes through the LIKE path — identical rows, so results
  // stay correct while the backfill is still draining.
  const fts = ftsAvailable && (await searchIndexReady());
  const built = buildSearchSql(q, fts, opts);
  if ((built as { empty?: boolean }).empty) return { items: [], nextCursor: null };
  const db = await getDb();
  const rows = await db.getAllAsync<VaultItem>(built.sql, built.params);
  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  const fullPage = opts.limit !== undefined && rows.length >= opts.limit;
  const sortField = opts.sortField ?? 'dateAdded';
  const cursorValue =
    sortField === 'dateTaken'
      ? (last?.date_taken ?? last?.date_added ?? 0)
      : sortField === 'name'
        ? (last?.name ?? '')
        : sortField === 'size'
          ? (last?.size ?? 0)
          : (last?.date_added ?? 0);
  return {
    items: rows,
    nextCursor: last && fullPage ? { value: cursorValue, id: last.id } : null,
  };
}

export async function listItemsInFolder(folderId: string, field: SortField, dir: SortDir): Promise<VaultItem[]> {
  const db = await getDb();
  return db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLUMNS} FROM items WHERE folder_id = ? ORDER BY ${sortSql(field, dir)}`,
    [folderId]
  );
}

/** SQLite's default host-parameter limit is ~999; stay well below it. */
const ID_CHUNK = 500;

function chunkIds(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK) as string[]);
  return chunks;
}

/**
 * Rehydrates rows for an id list in bounded chunks — used by the story build
 * cache, which stores ids only. Rows are returned flat; callers index by id.
 */
export async function listItemsByIds(ids: readonly string[]): Promise<VaultItem[]> {
  if (ids.length === 0) return [];
  const db = await getDb();
  const out: VaultItem[] = [];
  for (const chunk of chunkIds(ids)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db.getAllAsync<VaultItem>(
      `SELECT ${ITEM_COLUMNS} FROM items WHERE id IN (${placeholders})`,
      chunk
    );
    out.push(...rows);
  }
  return out;
}

export async function insertItem(item: VaultItem): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO items (${ITEM_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      item.meta_json,
      item.favorite ?? 0,
    ]
  );
}

export async function deleteItemRows(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(', ');
  await db.runAsync(`DELETE FROM items WHERE id IN (${placeholders})`, ids);
  // 1.4.0: per-video playback state must not outlive its item.
  await db.runAsync(`DELETE FROM video_adjustments WHERE item_id IN (${placeholders})`, ids);
}

export async function clearAllItems(): Promise<void> {
  const db = await getDb();
  // One transaction (1.4.4). ROOT CAUSE of the hanging wipe: the FTS5
  // delete trigger (`DELETE FROM search_fts WHERE item_id = old.id`) fires
  // per item, and `item_id` is UNINDEXED — every firing is a full scan of
  // the FTS table. Wiping ~9k items is therefore O(n²) full scans with
  // SQLCipher re-decrypting pages on eviction (measured: >10 min at ~117%
  // CPU in sqlite3_step, zero progress). Emptying search_fts wholesale
  // first is a single pass; the per-row trigger then scans an empty table.
  // Folders go too — a wipe is a wipe.
  // Shared-connection transaction. Safe from diag-flush interference since
  // 1.4.4 because insertDiagRows no longer issues its own BEGIN/COMMIT
  // (its commits used to steal non-exclusive transactions mid-flight:
  // "cannot commit - no transaction is active").
  await db.withTransactionAsync(async () => {
    const fts = await db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'search_fts'"
    );
    if (fts) await db.runAsync('DELETE FROM search_fts');
    await db.runAsync('DELETE FROM items');
    await db.runAsync('DELETE FROM video_adjustments');
    await db.runAsync('DELETE FROM folders');
  });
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

// ---------- backup / restore ----------

/** Everything needed to rebuild the vault, as plain rows. */
export async function dumpBackupData(): Promise<VaultBackupData> {
  const db = await getDb();
  const [items, folders, settings, storyPins, storyOrders] = await Promise.all([
    db.getAllAsync<VaultItem>(`SELECT ${ITEM_COLUMNS} FROM items`),
    db.getAllAsync<Folder>('SELECT id, name, parent_id, created_at FROM folders'),
    db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM settings'),
    db.getAllAsync<{ key: string; item_id: string; pos: number }>(
      'SELECT key, item_id, pos FROM story_pins'
    ),
    db.getAllAsync<{ key: string; order_json: string }>(
      'SELECT key, order_json FROM story_orders'
    ),
  ]);
  return { version: 1, exportedAt: Date.now(), items, folders, settings, storyPins, storyOrders };
}

/** Restores rows from a backup (idempotent — replaces by primary key). */
export async function restoreBackupData(data: VaultBackupData): Promise<number> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    // Embeddings are not part of a backup, so any persisted story build is
    // stale: force exactly one full rebuild after a restore.
    await db.runAsync('DELETE FROM story_build_cache');
    for (const f of data.folders ?? []) {
      await db.runAsync(
        'INSERT OR REPLACE INTO folders (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)',
        [f.id, f.name, f.parent_id, f.created_at]
      );
    }
    for (const item of data.items ?? []) {
      await db.runAsync(
        `INSERT OR REPLACE INTO items (${ITEM_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          item.meta_json,
          item.favorite ?? 0,
        ]
      );
    }
    for (const s of data.settings ?? []) {
      // 1.2.7: capture protection is a device-local security choice — a
      // backup must never silently weaken the current device's policy. Every
      // other setting restores as-is.
      if (s.key === 'preventScreenCapture') continue;
      await db.runAsync(
        'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
        [s.key, s.value]
      );
    }
    for (const p of data.storyPins ?? []) {
      await db.runAsync(
        'INSERT OR REPLACE INTO story_pins (key, item_id, pos) VALUES (?, ?, ?)',
        [p.key, p.item_id, p.pos]
      );
    }
    for (const o of data.storyOrders ?? []) {
      await db.runAsync(
        'INSERT OR REPLACE INTO story_orders (key, order_json) VALUES (?, ?)',
        [o.key, o.order_json]
      );
    }
  });
  return (data.items ?? []).length;
}

// ---------- story merges ----------

/**
 * Forces `itemIds` — plus anything already merged with them — into a single
 * merge group (`groupId` is the merged story's key). Previously-merged groups
 * are folded in so a re-merge never silently splits an earlier merge.
 */
export async function setMergeGroup(itemIds: string[], groupId: string): Promise<void> {
  if (itemIds.length === 0) return;
  const db = await getDb();
  const ph = itemIds.map(() => '?').join(', ');
  const existing = await db.getAllAsync<{ group_id: string }>(
    `SELECT DISTINCT group_id FROM story_merges WHERE item_id IN (${ph})`,
    itemIds
  );

  const allIds = new Set(itemIds);
  if (existing.length > 0) {
    const gph = existing.map((r) => '?').join(', ');
    const rows = await db.getAllAsync<{ item_id: string }>(
      `SELECT item_id FROM story_merges WHERE group_id IN (${gph})`,
      existing.map((r) => r.group_id)
    );
    for (const r of rows) allIds.add(r.item_id);
  }

  const ids = [...allIds];
  const ph2 = ids.map(() => '?').join(', ');
  await db.withTransactionAsync(async () => {
    await db.runAsync(`DELETE FROM story_merges WHERE item_id IN (${ph2})`, ids);
    for (const id of ids) {
      await db.runAsync('INSERT INTO story_merges (item_id, group_id) VALUES (?, ?)', [id, groupId]);
    }
  });
}

/** All merge rows — used by clustering to keep merged stories together. */
export async function getMergeRows(): Promise<{ item_id: string; group_id: string }[]> {
  const db = await getDb();
  return db.getAllAsync<{ item_id: string; group_id: string }>(
    'SELECT item_id, group_id FROM story_merges'
  );
}

/** Removes pins + manual order rows for a story key (used after a merge). */
export async function deleteStoryData(key: string): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM story_pins WHERE key = ?', [key]);
    await db.runAsync('DELETE FROM story_orders WHERE key = ?', [key]);
  });
}

// ---------- duplicates ----------

/** Summary of identical files (used for the badge + header). */
export async function duplicateSummary(type: MediaType): Promise<DuplicateSummary> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ n: number; bytes: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes
     FROM items WHERE type = ?
     GROUP BY content_hash HAVING COUNT(*) > 1`,
    [type]
  );
  let groups = 0;
  let items = 0;
  let bytes = 0;
  for (const r of rows) {
    groups++;
    items += r.n - 1;
    bytes += (r.bytes / r.n) * (r.n - 1);
  }
  return { groups, items, bytes: Math.round(bytes) };
}

/** Full groups of identical files, oldest first within each group. */
export async function getDuplicateGroups(type: MediaType): Promise<DuplicateGroup[]> {
  const db = await getDb();
  const hashes = await db.getAllAsync<{ content_hash: string }>(
    `SELECT content_hash FROM items WHERE type = ? GROUP BY content_hash HAVING COUNT(*) > 1`,
    [type]
  );
  if (hashes.length === 0) return [];

  const placeholders = hashes.map(() => '?').join(', ');
  const rows = await db.getAllAsync<VaultItem>(
    `SELECT ${ITEM_COLUMNS} FROM items
     WHERE type = ? AND content_hash IN (${placeholders})
     ORDER BY date_added ASC`,
    [type, ...hashes.map((h) => h.content_hash)]
  );

  const byHash = new Map<string, VaultItem[]>();
  for (const row of rows) {
    const list = byHash.get(row.content_hash) ?? [];
    list.push(row);
    byHash.set(row.content_hash, list);
  }
  return hashes
    .map((h) => ({ hash: h.content_hash, items: byHash.get(h.content_hash) ?? [] }))
    .filter((g) => g.items.length > 1);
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

/**
 * Embeddings for a subset of ids, chunked for the story reconcile pass. The
 * main `getImageEmbeddings()` loads the whole library (thousands × 5 KB);
 * incremental checks only need the stories' reps + pending + additions.
 */
export async function getImageEmbeddingsByIds(
  ids: readonly string[]
): Promise<{ id: string; embedding: Uint8Array }[]> {
  if (ids.length === 0) return [];
  const db = await getDb();
  const out: { id: string; embedding: Uint8Array }[] = [];
  for (const chunk of chunkIds(ids)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db.getAllAsync<{ id: string; embedding: Uint8Array }>(
      `SELECT id, embedding FROM items
        WHERE type = 'image' AND embedding IS NOT NULL AND id IN (${placeholders})`,
      chunk
    );
    out.push(...rows);
  }
  return out;
}

/**
 * Sorted ids of every embedded image — the universe digest input. Sorted here
 * so the caller hashes a stable sequence regardless of row order.
 */
export async function getImageEmbeddingIds(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>(
    "SELECT id FROM items WHERE type = 'image' AND embedding IS NOT NULL"
  );
  return rows.map((r) => r.id).sort();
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

// ---------- favorites ----------

export async function setFavorite(id: string, favorite: boolean): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE items SET favorite = ? WHERE id = ?', [favorite ? 1 : 0, id]);
}

export async function countFavorites(type: MediaType): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM items WHERE type = ? AND favorite = 1',
    [type]
  );
  return row?.n ?? 0;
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
  await db.withTransactionAsync(() => writeStoryPins(db, key, itemIds));
}

async function writeStoryPins(
  db: SQLite.SQLiteDatabase,
  key: string,
  itemIds: readonly string[]
): Promise<void> {
  await db.runAsync('DELETE FROM story_pins WHERE key = ?', [key]);
  for (let i = 0; i < itemIds.length; i++) {
    await db.runAsync(
      'INSERT OR REPLACE INTO story_pins (key, item_id, pos) VALUES (?, ?, ?)',
      [key, itemIds[i], i]
    );
  }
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

/**
 * Best-effort lookup of a saved order for a cluster whose membership changed.
 * Story keys are a hash of the member-id set, so importing an image produces a
 * new key and orphans the previous order. Here we find the stored order that
 * shares the most frames with the current cluster and return it when the match
 * is strong enough, so manual reorders survive vault changes (BUG-6).
 */
export async function getSavedStoryOrderByOverlap(
  memberIds: string[]
): Promise<{ key: string; ids: string[] } | null> {
  if (memberIds.length === 0) return null;
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; order_json: string }>(
    'SELECT key, order_json FROM story_orders'
  );
  const memberSet = new Set(memberIds);
  let best: { key: string; ids: string[] } | null = null;
  let bestOverlap = 0;
  for (const row of rows) {
    let raw: unknown;
    try {
      raw = JSON.parse(row.order_json);
    } catch {
      continue;
    }
    if (!Array.isArray(raw)) continue;
    const saved = raw.filter((id): id is string => typeof id === 'string');
    const overlap = saved.reduce((n, id) => (memberSet.has(id) ? n + 1 : n), 0);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = { key: row.key, ids: saved };
    }
  }
  if (!best || bestOverlap < 2) return null;
  const ratio = bestOverlap / Math.min(best.ids.length, memberIds.length);
  return ratio >= 0.5 ? best : null;
}

export async function saveStoryOrder(key: string, ids: string[]): Promise<void> {
  const db = await getDb();
  await writeStoryOrder(db, key, ids);
}

async function writeStoryOrder(
  db: SQLite.SQLiteDatabase,
  key: string,
  ids: readonly string[]
): Promise<void> {
  await db.runAsync(
    'INSERT INTO story_orders (key, order_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET order_json = excluded.order_json',
    [key, JSON.stringify(ids)]
  );
}

// ---------- story build cache (v1.2.5) ----------

export interface StoryBuildCacheRow {
  meta: StoryCacheMeta;
  payloadJson: string;
  updatedAt: number;
}

export async function getStoryBuildCache(): Promise<StoryBuildCacheRow | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    algo: number;
    model: string;
    threshold: number;
    pin_similarity: number;
    universe_digest: string;
    payload_json: string;
    updated_at: number;
  }>(
    'SELECT algo, model, threshold, pin_similarity, universe_digest, payload_json, updated_at FROM story_build_cache WHERE id = 1'
  );
  if (!row) return null;
  return {
    meta: {
      algo: row.algo,
      model: row.model,
      threshold: row.threshold,
      pinSimilarity: row.pin_similarity,
      universeDigest: row.universe_digest,
    },
    payloadJson: row.payload_json,
    updatedAt: row.updated_at,
  };
}

async function writeStoryBuildCache(
  db: SQLite.SQLiteDatabase,
  meta: StoryCacheMeta,
  payloadJson: string
): Promise<void> {
  await db.runAsync(
    `INSERT INTO story_build_cache
       (id, algo, model, threshold, pin_similarity, universe_digest, payload_json, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       algo = excluded.algo,
       model = excluded.model,
       threshold = excluded.threshold,
       pin_similarity = excluded.pin_similarity,
       universe_digest = excluded.universe_digest,
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at`,
    [
      meta.algo,
      meta.model,
      meta.threshold,
      meta.pinSimilarity,
      meta.universeDigest,
      payloadJson,
      Date.now(),
    ]
  );
}

export async function setStoryBuildCache(meta: StoryCacheMeta, payloadJson: string): Promise<void> {
  const db = await getDb();
  await writeStoryBuildCache(db, meta, payloadJson);
}

export interface StoryCacheWrite {
  meta: StoryCacheMeta;
  payloadJson: string;
  /** Pins/orders touched by the same mutation, written atomically with the cache. */
  pins?: { key: string; ids: string[] }[];
  orders?: { key: string; ids: string[] }[];
  /** Story keys that disappeared; their pin/order rows are deleted atomically. */
  deleteKeys?: string[];
}

/** Persists the payload and any touched pin/order rows in one transaction. */
export async function saveStoryBuildCache(write: StoryCacheWrite): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    for (const key of write.deleteKeys ?? []) {
      await db.runAsync('DELETE FROM story_pins WHERE key = ?', [key]);
      await db.runAsync('DELETE FROM story_orders WHERE key = ?', [key]);
    }
    for (const p of write.pins ?? []) await writeStoryPins(db, p.key, p.ids);
    for (const o of write.orders ?? []) await writeStoryOrder(db, o.key, o.ids);
    await writeStoryBuildCache(db, write.meta, write.payloadJson);
  });
}

export async function clearStoryBuildCache(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM story_build_cache');
}

/**
 * Deletes pin/order rows whose story key is not in `validKeys` — done after a
 * successful full rebuild so stable-id drift cannot leak rows forever.
 */
export async function pruneStoryRows(validKeys: readonly string[]): Promise<number> {
  const db = await getDb();
  const valid = new Set(validKeys);
  const [pinKeys, orderKeys] = await Promise.all([
    db.getAllAsync<{ key: string }>('SELECT DISTINCT key FROM story_pins'),
    db.getAllAsync<{ key: string }>('SELECT key FROM story_orders'),
  ]);
  const orphanPins = pinKeys.map((r) => r.key).filter((k) => !valid.has(k));
  const orphanOrders = orderKeys.map((r) => r.key).filter((k) => !valid.has(k));
  if (orphanPins.length === 0 && orphanOrders.length === 0) return 0;
  await db.withTransactionAsync(async () => {
    for (const key of orphanPins) {
      await db.runAsync('DELETE FROM story_pins WHERE key = ?', [key]);
    }
    for (const key of orphanOrders) {
      await db.runAsync('DELETE FROM story_orders WHERE key = ?', [key]);
    }
  });
  return orphanPins.length + orphanOrders.length;
}

/**
 * Clears derived rows that must not outlive the media they describe: the story
 * cache and both queue tables. Vault wipe calls this before deleting files so a
 * relaunch cannot resurrect queue jobs whose archives are gone.
 */
export async function clearDerivedState(): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM story_build_cache');
    await db.runAsync('DELETE FROM story_pins');
    await db.runAsync('DELETE FROM story_orders');
    await db.runAsync('DELETE FROM story_merges');
    await db.runAsync('DELETE FROM import_queue');
    await db.runAsync('DELETE FROM import_queue_entries');
    await db.runAsync('DELETE FROM upscale_queue');
    // 1.4.4: the transcode queue was missing here — reachable jobs for
    // deleted items resurrected on the next launch resume.
    await db.runAsync('DELETE FROM video_transcode_queue');
  });
}
