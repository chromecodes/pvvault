/**
 * Phase 2 round-trips against real SQLite (node:sqlite): filter-chip removal
 * (parse → build → run, before and after rewriting the query string) and
 * keyset pagination continuity across page boundaries.
 */
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseSearch } from '../search-grammar';
import { buildSearchSql, type SearchSortField } from '../search-query';
import { buildFilterChips, chipKeyForToken } from '../search-chips';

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
  ).run(
    r.id,
    r.type,
    r.name,
    `files/${r.id}`,
    r.ext,
    r.size,
    r.favorite,
    r.folder_id,
    r.date_added,
    `h-${r.id}`
  );
  // Mirror the v13 trigger for the FTS path (trigram index over name + ext).
  db.prepare(`INSERT INTO search_fts(item_id, text) VALUES (?, ?)`).run(
    r.id,
    `${r.name} ${r.ext}`
  );
}

function runSql(
  raw: string,
  ftsAvailable: boolean,
  opts: Parameters<typeof buildSearchSql>[2] = {}
): Row[] {
  const q = parseSearch(raw);
  const { sql, params } = buildSearchSql(q, ftsAvailable, opts);
  if (!sql) return [];
  return db.prepare(sql).all(...params) as unknown as Row[];
}

/** Removes a chip's token from the query string the way the search screen does. */
function removeToken(raw: string, chipKey: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .filter((tok) => chipKeyForToken(tok) !== chipKey)
    .join(' ');
}

beforeAll(() => {
  db = new DatabaseSync(':memory:');
  db.exec(DDL);
  // 250 items so pagination spans more than one 120-row page.
  for (let i = 0; i < 250; i++) {
    insertItem({ id: `p${String(i).padStart(3, '0')}`, size: 10_000 + i });
  }
  insertItem({ id: 'beach1', name: 'trip_beach_day.jpg', size: 12_000_000, favorite: 1 });
  insertItem({ id: 'beach2', name: 'beach_sunset.png', ext: 'png', size: 3_000_000 });
  insertItem({ id: 'vid1', name: 'VID_beach_clip.mp4', type: 'video', ext: 'mp4', size: 900_000_000 });
  insertItem({ id: 'small', name: 'tiny.txt', ext: 'txt', size: 10, favorite: 1 });
});

afterAll(() => {
  db.close();
});

describe('chip removal — parse → build → run round-trips', () => {
  it('chip list covers every structured filter in the query', () => {
    const chips = buildFilterChips(parseSearch('beach type:image fav:true >2mb after:2025-01 folder:trip'));
    expect(chips.map((c) => c.token)).toEqual([
      'type:image',
      'fav:true',
      '>=2000001',
      'after:2025-01-01',
      'folder:trip',
    ]);
  });

  it('removal matching normalizes raw tokens onto chip keys', () => {
    expect(chipKeyForToken('type:image')).toBe('type-image');
    expect(chipKeyForToken('t:photo')).toBe('type-image');
    expect(chipKeyForToken('vids')).toBe(null);
    expect(chipKeyForToken('favorite:y')).toBe('fav');
    expect(chipKeyForToken('>2mb')).toBe('sizeMin');
    expect(chipKeyForToken('>=2000001')).toBe('sizeMin');
    expect(chipKeyForToken('<1kb')).toBe('sizeMax');
    expect(chipKeyForToken('after:2025-01')).toBe('dateMin');
    expect(chipKeyForToken('before:2025-01-15')).toBe('dateMax');
    expect(chipKeyForToken('in:trip')).toBe('folder-trip');
    expect(chipKeyForToken('beach')).toBe(null);
    expect(chipKeyForToken('unknown:x')).toBe(null);
    expect(chipKeyForToken('2024')).toBe(null);
    expect(chipKeyForToken('')).toBe(null);
  });

  it('text-only queries produce no chips', () => {
    expect(buildFilterChips(parseSearch('beach sunset'))).toEqual([]);
    expect(buildFilterChips(parseSearch(''))).toEqual([]);
  });

  it('type chip removal widens results back to both media types (FTS path)', () => {
    const before = runSql('beach type:image', true);
    expect(before.map((r) => r.id).sort()).toEqual(['beach1', 'beach2']);
    const after = runSql(removeToken('beach type:image', 'type-image'), true);
    expect(after.map((r) => r.id).sort()).toEqual(['beach1', 'beach2', 'vid1']);
  });

  it('type chip removal agrees on the LIKE path', () => {
    const after = runSql(removeToken('beach type:image', 'type-image'), false);
    expect(after.map((r) => r.id).sort()).toEqual(['beach1', 'beach2', 'vid1']);
  });

  it('fav chip removal re-includes unfavorited items', () => {
    const before = runSql('beach fav:true', true);
    expect(before.map((r) => r.id)).toEqual(['beach1']);
    const after = runSql(removeToken('beach fav:true', 'fav'), true);
    expect(after.map((r) => r.id).sort()).toEqual(['beach1', 'beach2', 'vid1']);
  });

  it('size chip removal re-includes small items', () => {
    const before = runSql('>1mb', true);
    expect(before.map((r) => r.id).sort()).toEqual(['beach1', 'beach2', 'vid1']);
    const after = runSql(removeToken('>1mb', 'sizeMin'), true);
    expect(after.map((r) => r.id).length).toBe(254);
  });

  it('date chip removal re-includes out-of-window items', () => {
    const before = runSql('after:2026 before:2027', true);
    expect(before).toEqual([]);
    const after = runSql(removeToken('after:2026', 'dateMin'), true);
    expect(after.map((r) => r.id).length).toBe(254);
  });

  it('clear-all removes every structured token, keeps free text', () => {
    const raw = 'beach type:image fav:true >2mb after:2025-01';
    let next = raw;
    for (const chip of buildFilterChips(parseSearch(raw))) {
      next = removeToken(next, chip.key);
    }
    expect(next).toBe('beach');
    expect(runSql(next, true).map((r) => r.id).sort()).toEqual(['beach1', 'beach2', 'vid1']);
  });
});

describe('keyset pagination — cursor continuity', () => {
  const cases: SearchSortField[] = ['dateAdded', 'name', 'size'];

  for (const sortField of cases) {
    for (const sortDir of ['asc', 'desc'] as const) {
      it(`walks all rows in order without gaps or dupes (${sortField} ${sortDir})`, () => {
        const seen: string[] = [];
        let cursor: { value: string | number; id: string } | null = null;
        for (let page = 0; page < 5; page++) {
          const rows = runSql('', true, {
            sortField,
            sortDir,
            cursor,
            limit: 120,
          });
          if (rows.length === 0) break;
          seen.push(...rows.map((r) => r.id));
          expect(rows.length).toBeLessThanOrEqual(120);
          const last = rows[rows.length - 1];
          cursor = {
            value:
              sortField === 'name' ? last.name : sortField === 'size' ? last.size : last.date_added,
            id: last.id,
          };
          if (rows.length < 120) break;
        }
        // 250 identical-timestamp p* items + 4 specials = 254 total.
        expect(seen.length).toBe(254);
        expect(new Set(seen).size).toBe(254);
        // Keyset order must be monotonic in the sort key (ties broken by id).
        // Name compares case-insensitively to mirror the SQL COLLATE NOCASE.
        const keyed = seen.map((id) => {
          const rows = db.prepare('SELECT name, size, date_added FROM items WHERE id = ?').get(id) as {
            name: string;
            size: number;
            date_added: number;
          };
          return { id, ...rows };
        });
        const fold = (v: string | number) => (sortField === 'name' ? String(v).toLowerCase() : v);
        for (let i = 1; i < keyed.length; i++) {
          const a = keyed[i - 1];
          const b = keyed[i];
          const av = fold(sortField === 'name' ? a.name : sortField === 'size' ? a.size : a.date_added);
          const bv = fold(sortField === 'name' ? b.name : sortField === 'size' ? b.size : b.date_added);
          if (av === bv) {
            expect(a.id < b.id || (sortDir === 'desc' && a.id > b.id)).toBe(true);
          } else if (sortDir === 'asc') {
            expect(av < bv).toBe(true);
          } else {
            expect(av > bv).toBe(true);
          }
        }
      });
    }
  }

  it('paged text search matches the unpaginated result exactly', () => {
    const oneShot = runSql('p0', true).map((r) => r.id);
    const seen: string[] = [];
    let cursor: { value: string | number; id: string } | null = null;
    for (;;) {
      const rows = runSql('p0', true, { cursor, limit: 120 });
      if (rows.length === 0) break;
      seen.push(...rows.map((r) => r.id));
      const last = rows[rows.length - 1];
      cursor = { value: last.date_added, id: last.id };
      if (rows.length < 120) break;
    }
    expect(seen).toEqual(oneShot);
  });

  it('cursor respects the media-type scope', () => {
    let cursor: { value: string | number; id: string } | null = null;
    let videoCount = 0;
    let imageCount = 0;
    for (;;) {
      const rows = runSql('', true, { type: 'video', cursor, limit: 120 });
      if (rows.length === 0) break;
      videoCount += rows.length;
      expect(rows.every((r) => r.type === 'video')).toBe(true);
      const last = rows[rows.length - 1];
      cursor = { value: last.date_added, id: last.id };
      if (rows.length < 120) break;
    }
    for (;;) {
      const rows = runSql('', true, { type: 'image', cursor, limit: 120 });
      if (rows.length === 0) break;
      imageCount += rows.length;
      expect(rows.every((r) => r.type === 'image')).toBe(true);
      const last = rows[rows.length - 1];
      cursor = { value: last.date_added, id: last.id };
      if (rows.length < 120) break;
    }
    expect(videoCount).toBe(1);
    expect(imageCount).toBe(253);
  });
});
