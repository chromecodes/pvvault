import { describe, expect, it } from 'vitest';
import { parseSearch } from '../search-grammar';
import { buildSearchSql } from '../search-query';

describe('buildSearchSql — shape and safety', () => {
  it('empty query lists everything (scoped by tab type)', () => {
    const r = buildSearchSql(parseSearch(''), true, { type: 'image', limit: 120 });
    expect(r.sql).toContain('i.type IN (?)');
    expect(r.params).toEqual(['image']);
    expect(r.sql).toContain('LIMIT 120');
  });

  it('no user text is interpolated into SQL', () => {
    const r = buildSearchSql(parseSearch("beach'; DROP TABLE items;-- '"), true, {});
    expect(r.sql).not.toContain('DROP');
    expect(r.params.some((p) => String(p).includes('DROP'))).toBe(true);
  });

  it('sort columns are whitelisted only', () => {
    const expected: Record<string, string> = {
      dateAdded: 'i.date_added',
      dateTaken: 'COALESCE(i.date_taken, i.date_added)',
      name: 'i.name COLLATE NOCASE',
      size: 'i.size',
    };
    for (const f of ['dateAdded', 'dateTaken', 'name', 'size'] as const) {
      const r = buildSearchSql(parseSearch(''), true, { sortField: f, sortDir: 'asc' });
      expect(r.sql).toContain(`ORDER BY ${expected[f]} ASC, i.id ASC`);
    }
  });
});

describe('buildSearchSql — FTS vs LIKE routing', () => {
  it('routes ≥3-char tokens to FTS, short ones to LIKE', () => {
    const r = buildSearchSql(parseSearch('beach ea'), true, {});
    expect(r.usedFts).toBe(true);
    expect(r.sql).toContain('search_fts MATCH ?');
    expect(r.sql).toContain('i.name LIKE ?');
    expect(r.params).toContain('"beach"');
    expect(r.params).toContain('%ea%');
  });

  it('falls back to all-LIKE when FTS is unavailable', () => {
    const r = buildSearchSql(parseSearch('beach ea'), false, {});
    expect(r.usedFts).toBe(false);
    expect(r.sql).not.toContain('search_fts');
    expect(r.params.filter((p) => typeof p === 'string' && p.includes('%beach%')).length).toBeGreaterThan(0);
  });

  it('wraps FTS tokens in phrases and escapes quotes', () => {
    const r = buildSearchSql(parseSearch('a"b beach'), true, {});
    expect(r.params).toContain('"a""b" "beach"');
  });
});

describe('buildSearchSql — structured filters', () => {
  it('type filter intersects with the tab scope', () => {
    const r = buildSearchSql(parseSearch('type:video'), true, { type: 'image' });
    expect((r as { empty?: boolean }).empty).toBe(true);
  });

  it('favorite, size, dates, folders, numbers all parameterize', () => {
    const q = parseSearch('fav:true >2mb after:2025-06 folder:trip 4032');
    const r = buildSearchSql(q, true, {});
    expect(r.params).toContain(1);
    expect(r.params).toContain(2 * 1000 ** 2 + 1);
    expect(r.params).toContain(Date.UTC(2025, 5, 1));
    expect(r.params).toContain('%trip%');
    expect(r.params.filter((p) => p === 4032).length).toBe(4);
  });

  it('keyset cursor is applied with sort direction', () => {
    const r = buildSearchSql(parseSearch(''), true, {
      sortField: 'dateAdded',
      sortDir: 'desc',
      cursor: { value: 1700000000000, id: 'abc' },
    });
    expect(r.sql).toContain('(i.date_added < ? OR (i.date_added = ? AND i.id < ?))');
  });
});
