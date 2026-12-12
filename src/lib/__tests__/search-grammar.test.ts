import { describe, expect, it } from 'vitest';
import { isEmptyQuery, parseSearch } from '../search-grammar';

describe('parseSearch — free text', () => {
  it('splits words, preserves original case (matching is DB-side NOCASE)', () => {
    const q = parseSearch('  Beach   SUNSET  ');
    expect(q.text).toEqual(['Beach', 'SUNSET']);
  });

  it('empty input yields an empty query', () => {
    expect(isEmptyQuery(parseSearch(''))).toBe(true);
    expect(isEmptyQuery(parseSearch('   '))).toBe(true);
  });

  it('unknown key:value degrades to free text (never errors)', () => {
    const q = parseSearch('camera:xyz beach');
    expect(q.text).toEqual(['camera:xyz', 'beach']);
  });
});

describe('parseSearch — type tokens', () => {
  it('accepts type:image and aliases', () => {
    expect(parseSearch('type:photo').types).toEqual(['image']);
    expect(parseSearch('type:vid').types).toEqual(['video']);
    expect(parseSearch('type:movie').types).toEqual(['video']);
  });

  it('dedupes and preserves order', () => {
    expect(parseSearch('type:video type:image type:video').types).toEqual(['video', 'image']);
  });

  it('falls back to text on unknown type value', () => {
    const q = parseSearch('type:gif');
    expect(q.types).toEqual([]);
    expect(q.text).toEqual(['type:gif']);
  });
});

describe('parseSearch — favorites', () => {
  it('parses fav:true / fav:false and aliases', () => {
    expect(parseSearch('fav:true').fav).toBe(true);
    expect(parseSearch('favorite:no').fav).toBe(false);
    expect(parseSearch('fav:star').fav).toBe(true);
    expect(parseSearch('fav:0').fav).toBe(false);
  });

  it('unknown fav value becomes text', () => {
    const q = parseSearch('fav:maybe');
    expect(q.fav).toBeNull();
    expect(q.text).toEqual(['fav:maybe']);
  });
});

describe('parseSearch — folder', () => {
  it('collects folder name substrings', () => {
    expect(parseSearch('folder:trip in:europe').folders).toEqual(['trip', 'europe']);
  });
});

describe('parseSearch — size bounds', () => {
  it('parses >10mb and <1.5gib into byte bounds', () => {
    const q = parseSearch('>10mb <1.5gib');
    expect(q.sizeMin).toBe(10 * 1000 ** 2 + 1); // strict >
    expect(q.sizeMax).toBe(Math.round(1.5 * 1024 ** 3) - 1); // strict <
  });

  it('supports >= and <= inclusively', () => {
    const q = parseSearch('>=2kb <=500b');
    expect(q.sizeMin).toBe(2000);
    expect(q.sizeMax).toBe(500);
  });

  it('tightens conflicting bounds to the stricter one', () => {
    const q = parseSearch('>5mb >10mb <2mb <1mb');
    expect(q.sizeMin).toBe(10 * 1000 ** 2 + 1);
    expect(q.sizeMax).toBe(1000 ** 2 - 1);
  });

  it('malformed bound degrades to free text', () => {
    const q = parseSearch('>heavy');
    expect(q.sizeMin).toBeNull();
    expect(q.text).toEqual(['>heavy']);
  });
});

describe('parseSearch — dates', () => {
  it('after:year starts at that Jan 1; before:2026 caps at Jan 1', () => {
    const q = parseSearch('after:2025 before:2026');
    expect(q.dateMin).toBe(Date.UTC(2025, 0, 1));
    expect(q.dateMax).toBe(Date.UTC(2026, 0, 1));
  });

  it('after:month starts at the 1st of that month', () => {
    const q = parseSearch('after:2025-06 before:2025-07');
    expect(q.dateMin).toBe(Date.UTC(2025, 5, 1));
    expect(q.dateMax).toBe(Date.UTC(2025, 6, 1));
  });

  it('after:day starts at that day', () => {
    const q = parseSearch('after:2025-06-15 before:2025-06-16');
    expect(q.dateMin).toBe(Date.UTC(2025, 5, 15));
    expect(q.dateMax).toBe(Date.UTC(2025, 5, 16));
  });

  it('malformed date degrades to text', () => {
    const q = parseSearch('after:yesterday');
    expect(q.dateMin).toBeNull();
    expect(q.text).toEqual(['after:yesterday']);
  });
});

describe('parseSearch — bare numbers', () => {
  it('collects numeric tokens', () => {
    expect(parseSearch('2025 4032 1048576').numbers).toEqual([2025, 4032, 1048576]);
  });
});

describe('parseSearch — combined grammar', () => {
  it('handles a kitchen-sink query', () => {
    const q = parseSearch('beach type:image fav:true >2mb after:2024-01 folder:summer');
    expect(q.text).toEqual(['beach']);
    expect(q.types).toEqual(['image']);
    expect(q.fav).toBe(true);
    expect(q.sizeMin).toBe(2 * 1000 ** 2 + 1);
    expect(q.dateMin).toBe(Date.UTC(2024, 0, 1));
    expect(q.folders).toEqual(['summer']);
  });
});
