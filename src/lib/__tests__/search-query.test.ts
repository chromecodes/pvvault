/**
 * SQL-builder tests written from PLAN.md Update 5:
 *  - parameterized SQL only (no user text interpolated),
 *  - FTS path for ≥3-char text tokens, LIKE fallback otherwise,
 *  - both paths must express the same match domain (name/ext/folder/metadata),
 *  - whitelisted sorts + keyset pagination.
 */
import { describe, expect, it } from 'vitest';
import { isEmptyQuery, parseSearch } from '../search-grammar';
import { buildSearchSql, type SearchSortField } from '../search-query';

const FTS_ON = true;

describe('search query builder', () => {
  it('never interpolates user text into SQL', () => {
    const q = parseSearch("beach'; DROP TABLE items;-- Robert\"); SELECT * FROM x");
    const { sql, params } = buildSearchSql(q, FTS_ON);
    const strings = params.filter((p): p is string => typeof p === 'string');
    expect(strings.length).toBeGreaterThan(0);
    expect(strings.some((s) => s.includes('DROP'))).toBe(true);
    expect(sql).not.toContain('DROP');
    expect(sql).not.toContain('Robert');
    expect(sql).toContain('?');
  });

  it('escapes LIKE wildcards in user text', () => {
    const q = parseSearch('a%b_c\\d');
    const { params } = buildSearchSql(q, false); // force LIKE path
    expect(params).toContain('%a\\%b\\_c\\\\d%');
  });

  it('escapes double quotes in FTS phrases', () => {
    const q = parseSearch('say "hi" now');
    const { params, usedFts } = buildSearchSql(q, FTS_ON);
    expect(usedFts).toBe(true);
    expect(params[0]).toBe('"say" """hi""" "now"');
  });

  it('uses FTS only for ≥3-char tokens', () => {
    const q3 = parseSearch('beach');
    expect(buildSearchSql(q3, FTS_ON).usedFts).toBe(true);
    const q2 = parseSearch('ab');
    expect(buildSearchSql(q2, FTS_ON).usedFts).toBe(false);
    const mixed = parseSearch('beach ab');
    expect(buildSearchSql(mixed, FTS_ON).usedFts).toBe(false);
  });

  it('reports usedFts=false when FTS is unavailable', () => {
    const q = parseSearch('beach');
    const built = buildSearchSql(q, false);
    expect(built.usedFts).toBe(false);
    expect(built.sql).toContain('LIKE');
  });

  it('usedFts=false when the query has no text tokens at all', () => {
    const q = parseSearch('type:image');
    expect(buildSearchSql(q, FTS_ON).usedFts).toBe(false);
  });

  it('LIKE fallback also searches the metadata slice (identical domain to FTS)', () => {
    const q = parseSearch('canon');
    const built = buildSearchSql(q, false);
    expect(built.sql).toContain('meta_json');
    expect(built.params.some((p) => p === '%canon%')).toBe(true);
  });

  it('FTS path matches through the search_fts index', () => {
    const q = parseSearch('beach');
    const built = buildSearchSql(q, FTS_ON);
    expect(built.sql).toContain('search_fts MATCH');
    expect(built.params).toContain('"beach"');
  });

  it('intersect UI tab scope with type: tokens', () => {
    const both = parseSearch('type:image type:video');
    const built = buildSearchSql(both, FTS_ON, { type: 'image' });
    expect((built as { empty?: boolean }).empty).toBeUndefined();
    expect(built.params).toContain('image');
    expect(built.params).not.toContain('video');

    const single = parseSearch('type:image');
    const ok = buildSearchSql(single, FTS_ON, { type: 'image' });
    expect(ok.params).toContain('image');
  });

  it('empty result marker is honored for contradiction queries', () => {
    const q = parseSearch('type:video');
    const built = buildSearchSql(q, FTS_ON, { type: 'image' });
    expect((built as { empty?: boolean }).empty).toBe(true);
    expect(isEmptyQuery(q)).toBe(false);
  });

  it('whitelists sorts and falls back to dateAdded on unknown runtime values', () => {
    const q = parseSearch('beach');
    const legit = buildSearchSql(q, FTS_ON, { sortField: 'name', sortDir: 'asc' });
    expect(legit.sql).toContain('ORDER BY i.name COLLATE NOCASE ASC');
    const hostile = buildSearchSql(q, FTS_ON, {
      sortField: 'date_added; DROP TABLE items' as unknown as SearchSortField,
    });
    expect(hostile.sql).not.toContain('DROP');
    expect(hostile.sql).toContain('ORDER BY i.date_added DESC');
  });

  it('builds keyset cursor clauses with direction-correct operators', () => {
    const q = parseSearch('beach');
    const desc = buildSearchSql(q, FTS_ON, {
      sortField: 'dateAdded',
      sortDir: 'desc',
      cursor: { value: 123, id: 'it1' },
    });
    expect(desc.sql).toContain('(i.date_added < ? OR (i.date_added = ? AND i.id < ?))');
    expect(desc.params).toContain(123);

    const asc = buildSearchSql(q, FTS_ON, {
      sortField: 'name',
      sortDir: 'asc',
      cursor: { value: 'IMG_0001.jpg', id: 'it1' },
    });
    expect(asc.sql).toContain('(i.name COLLATE NOCASE > ?');
  });

  it('applies LIMIT only when a limit is given, floored at 1', () => {
    const q = parseSearch('beach');
    expect(buildSearchSql(q, FTS_ON).sql).not.toContain('LIMIT');
    expect(buildSearchSql(q, FTS_ON, { limit: 50 }).sql).toContain('LIMIT 50');
    expect(buildSearchSql(q, FTS_ON, { limit: 0 }).sql).toContain('LIMIT 1');
  });

  it('encodes size, date, folder, fav and number filters', () => {
    const q = parseSearch('>10mb after:2025 folder:trip fav:true 800');
    const { sql, params } = buildSearchSql(q, FTS_ON);
    expect(sql).toContain('i.size >= ?');
    expect(params).toContain(10_000_001);
    expect(sql).toContain('COALESCE(i.date_taken, i.date_added) >= ?');
    expect(params).toContain(Date.UTC(2025, 0, 1));
    expect(sql).toContain('i.folder_id IN (SELECT id FROM folders WHERE name LIKE ?');
    expect(params).toContain('%trip%');
    expect(sql).toContain('i.favorite = ?');
    expect(params).toContain(1);
    expect(sql).toContain('i.width = ?');
    expect(params).toContain(800);
  });

  it('encodes resolution (pixel) bounds and camera tokens (tier 2)', () => {
    const q = parseSearch('>12mp <2.5mp camera:canon cam:pixel');
    const { sql, params } = buildSearchSql(q, FTS_ON);
    expect(sql).toContain('(i.width * i.height) >= ?');
    expect(params).toContain(12_000_001);
    expect(sql).toContain('(i.width * i.height) <= ?');
    expect(params).toContain(2_500_000 - 1);
    expect(sql).toContain("substr(COALESCE(i.meta_json, ''), 1, 2000) LIKE ? ESCAPE '\\'");
    expect(params).toContain('%canon%');
    expect(params).toContain('%pixel%');
  });

  it('selects the full VaultItem column set (viewer handoff works from search)', () => {
    const built = buildSearchSql(parseSearch('beach'), FTS_ON);
    expect(built.sql).toContain('i.meta_json');
    expect(built.sql).toContain('i.favorite');
    expect(built.sql).toContain('i.thumb_path');
  });
});
