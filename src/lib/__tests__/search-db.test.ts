/**
 * Integration tests for the search layer against real SQLite (node:sqlite,
 * which — like the shipped libexpo-sqlite.so — has FTS5 + trigram).
 *
 * Mirrors the v13 migration DDL (search_fts + triggers + backfill) so the
 * trigger semantics are exercised for real, and proves the FTS and LIKE
 * query paths return identical rows (the Update 5 phase-1 gate).
 */
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseSearch } from '../search-grammar';
import { buildSearchSql } from '../search-query';

const DDL = `
  CREATE TABLE items (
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
    content_hash TEXT NOT NULL,
    folder_id TEXT,
    meta_json TEXT,
    favorite INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE folders (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    parent_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE VIRTUAL TABLE search_fts USING fts5(
    item_id UNINDEXED,
    text,
    tokenize = 'trigram'
  );
  CREATE TRIGGER search_fts_ai AFTER INSERT ON items BEGIN
    INSERT INTO search_fts(item_id, text)
    SELECT new.id, COALESCE(folder_text.folder, '') || ' ' || new.name || ' ' || new.ext
    FROM (
      SELECT (SELECT group_concat(name, ' ') FROM folders
              WHERE id = new.folder_id) AS folder
    ) AS folder_text;
  END;
  CREATE TRIGGER search_fts_ad AFTER DELETE ON items BEGIN
    DELETE FROM search_fts WHERE item_id = old.id;
  END;
  CREATE TRIGGER search_fts_au AFTER UPDATE OF name, ext, folder_id ON items BEGIN
    DELETE FROM search_fts WHERE item_id = old.id;
    INSERT INTO search_fts(item_id, text)
    SELECT new.id, COALESCE(folder_text.folder, '') || ' ' || new.name || ' ' || new.ext
    FROM (
      SELECT (SELECT group_concat(name, ' ') FROM folders
              WHERE id = new.folder_id) AS folder
    ) AS folder_text;
  END;
`;

interface Row {
  id: string;
  type: string;
  name: string;
  ext: string;
  size: number;
  favorite: number;
  folder_id: string | null;
  date_added: number;
}

let db: DatabaseSync;

function insertItem(overrides: Partial<Row> & { id: string }): void {
  const r = {
    type: 'image',
    name: `IMG_${overrides.id}.jpg`,
    ext: 'jpg',
    size: 1000,
    favorite: 0,
    folder_id: null,
    date_added: Date.UTC(2025, 5, 15),
    ...overrides,
  } as Row;
  db.prepare(
    `INSERT INTO items (id, type, name, file_path, ext, size, favorite, folder_id, date_added, content_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(r.id, r.type, r.name, `files/${r.id}`, r.ext, r.size, r.favorite, r.folder_id, r.date_added, `h-${r.id}`);
}

/** Runs the built SQL against node:sqlite (named params not used; all `?`). */
function runSearch(raw: string, ftsAvailable: boolean): Row[] {
  const q = parseSearch(raw);
  const { sql, params } = buildSearchSql(q, ftsAvailable, { limit: 120 });
  if (!sql) return [];
  return db.prepare(sql).all(...params) as unknown as Row[];
}

beforeAll(() => {
  db = new DatabaseSync(':memory:');
  db.exec(DDL);
  db.prepare(`INSERT INTO folders (id, name, parent_id, created_at) VALUES ('f1', 'Summer Trip', NULL, 0)`).run();
  insertItem({ id: 'a', name: 'IMG_20250612_beach.jpg', size: 12_000_000, folder_id: 'f1' });
  insertItem({ id: 'b', name: 'VID_20250701_sunset.mp4', type: 'video', ext: 'mp4', size: 900_000_000, date_added: Date.UTC(2025, 6, 1) });
  insertItem({ id: 'c', name: 'screenshot_01.png', ext: 'png', size: 500_000, favorite: 1 });
  insertItem({ id: 'd', name: 'beach_sunset.png', ext: 'png', size: 3_000_000, favorite: 1, date_added: Date.UTC(2024, 0, 10) });
});

afterAll(() => {
  db.close();
});

describe('migration shape', () => {
  it('triggers keep the FTS index in step with items', () => {
    const ftsCount = () => db.prepare('SELECT count(*) AS n FROM search_fts').get()!.n as number;
    const before = ftsCount();

    // INSERT (restore path) indexes the new row.
    insertItem({ id: 'trig', name: 'restored_file.jpg', folder_id: 'f1' });
    expect(ftsCount()).toBe(before + 1);

    // UPDATE (rename + move) re-indexes.
    db.exec(`UPDATE items SET name = 'renamed_ea.jpg', folder_id = 'f1' WHERE id = 'trig'`);
    const row = db.prepare(`SELECT text FROM search_fts WHERE item_id = 'trig'`).get()!.text as string;
    expect(row).toContain('renamed_ea.jpg');
    expect(row).toContain('Summer Trip');

    // DELETE removes the row.
    db.exec(`DELETE FROM items WHERE id = 'trig'`);
    expect(ftsCount()).toBe(before);
    expect(db.prepare(`SELECT count(*) AS n FROM search_fts WHERE item_id = 'trig'`).get()!.n).toBe(0);
  });
});

describe('search semantics — FTS and LIKE paths agree', () => {
  it('substring across glued filename text', () => {
    const fts = runSearch('beach', true);
    const like = runSearch('beach', false);
    expect(fts.map((r) => r.id).sort()).toEqual(['a', 'd']);
    expect(like.map((r) => r.id).sort()).toEqual(fts.map((r) => r.id).sort());
  });

  it('case-insensitive', () => {
    expect(runSearch('BEACH', true).map((r) => r.id).sort()).toEqual(['a', 'd']);
  });

  it('2-char token routes to LIKE and still matches', () => {
    const r = runSearch('ea', false);
    expect(r.map((x) => x.id).sort()).toEqual(['a', 'd']);
    // FTS build also returns them — the builder reroutes short tokens.
    expect(runSearch('ea', true).map((x) => x.id).sort()).toEqual(['a', 'd']);
  });

  it('folder token matches folder name substrings', () => {
    const fts = runSearch('folder:summer', true);
    const like = runSearch('folder:summer', false);
    expect(fts.map((r) => r.id)).toEqual(['a']);
    expect(like.map((r) => r.id)).toEqual(['a']);
  });

  it('type + text combine', () => {
    expect(runSearch('sunset type:video', true).map((r) => r.id)).toEqual(['b']);
  });

  it('fav filter', () => {
    expect(runSearch('fav:true', true).map((r) => r.id).sort()).toEqual(['c', 'd']);
    expect(runSearch('fav:false', true).length).toBe(2);
  });

  it('size bounds', () => {
    expect(runSearch('>10mb', true).map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(runSearch('<1mb', true).map((r) => r.id)).toEqual(['c']);
  });

  it('date windows hit the effective date', () => {
    expect(runSearch('after:2025-07 before:2025-08', true).map((r) => r.id)).toEqual(['b']);
    expect(runSearch('after:2024 before:2025', true).map((r) => r.id)).toEqual(['d']);
  });

  it('bare number matches size and year', () => {
    expect(runSearch('900000000', true).map((r) => r.id)).toEqual(['b']);
    expect(runSearch('2025', true).map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('no matches on garbage', () => {
    expect(runSearch('zzzqqqxxx', true)).toEqual([]);
    expect(runSearch('zzzqqqxxx', false)).toEqual([]);
  });
});

describe('resumability', () => {
  it('backfill pattern: DELETE + INSERT OR REPLACE inside one transaction stays deduped', () => {
    db.exec('BEGIN');
    db.exec(`DELETE FROM search_fts WHERE item_id = 'a'`);
    db.exec(`INSERT OR REPLACE INTO search_fts(item_id, text) SELECT id, name || ' ' || ext FROM items WHERE id = 'a'`);
    db.exec('COMMIT');
    expect(db.prepare(`SELECT count(*) AS n FROM search_fts WHERE item_id = 'a'`).get()!.n).toBe(1);
  });
});
