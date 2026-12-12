/**
 * Grammar tests written from PLAN.md Update 5 (not from the implementation):
 * every documented token must parse, every unknown token must degrade to
 * free text — the parser is total and never throws.
 */
import { describe, expect, it } from 'vitest';
import { isEmptyQuery, parseSearch, SEARCH_META_CAP } from '../search-grammar';

describe('search grammar — PLAN.md Update 5', () => {
  it('empty / whitespace input yields an empty query', () => {
    expect(isEmptyQuery(parseSearch(''))).toBe(true);
    expect(isEmptyQuery(parseSearch('   \t  '))).toBe(true);
  });

  it('free text keeps tokens (case preserved for the caller to fold)', () => {
    const q = parseSearch('beach sunset');
    expect(q.text).toEqual(['beach', 'sunset']);
    expect(q.fav).toBeNull();
  });

  describe('type:', () => {
    it('maps aliases to image/video', () => {
      expect(parseSearch('type:photo').types).toEqual(['image']);
      expect(parseSearch('type:pic').types).toEqual(['image']);
      expect(parseSearch('type:vid').types).toEqual(['video']);
      expect(parseSearch('type:movie').types).toEqual(['video']);
      expect(parseSearch('t:video').types).toEqual(['video']);
    });
    it('dedupes', () => {
      expect(parseSearch('type:image type:photo').types).toEqual(['image']);
    });
    it('degrades unknown values to free text', () => {
      const q = parseSearch('type:gif');
      expect(q.types).toEqual([]);
      expect(q.text).toEqual(['type:gif']);
    });
  });

  describe('folder:', () => {
    it('parses name substrings (also `in:`)', () => {
      expect(parseSearch('folder:trip').folders).toEqual(['trip']);
      expect(parseSearch('in:2025').folders).toEqual(['2025']);
    });
    it('allows multiple folder tokens', () => {
      expect(parseSearch('folder:a folder:b').folders).toEqual(['a', 'b']);
    });
  });

  describe('camera: (tier 2)', () => {
    it('parses camera tokens (also `cam:`)', () => {
      expect(parseSearch('camera:canon').cameras).toEqual(['canon']);
      expect(parseSearch('cam:r5').cameras).toEqual(['r5']);
    });
    it('counts as non-empty', () => {
      expect(isEmptyQuery(parseSearch('camera:pixel'))).toBe(false);
    });
  });

  describe('fav:', () => {
    it.each([
      ['fav:true', true],
      ['favorite:1', true],
      ['fav:star', true],
      ['fav:no', false],
      ['favorite:off', false],
      ['fav:unfav', false],
    ])('%s → %s', (token, fav) => {
      expect(parseSearch(token).fav).toBe(fav);
    });
    it('degrades unknown values to free text', () => {
      const q = parseSearch('fav:banana');
      expect(q.fav).toBeNull();
      expect(q.text).toEqual(['fav:banana']);
    });
  });

  describe('before:/after: date windows', () => {
    it('after:2025 → start of 2025 (UTC ms)', () => {
      expect(parseSearch('after:2025').dateMin).toBe(Date.UTC(2025, 0, 1));
      expect(parseSearch('after:2025').dateMax).toBeNull();
    });
    it('before:2025 → start of 2025 (exclusive end)', () => {
      expect(parseSearch('before:2025').dateMax).toBe(Date.UTC(2025, 0, 1));
      expect(parseSearch('before:2025').dateMin).toBeNull();
    });
    it('after:2025-06 before:2025-07 brackets exactly June 2025', () => {
      const q = parseSearch('after:2025-06 before:2025-07');
      expect(q.dateMin).toBe(Date.UTC(2025, 5, 1));
      expect(q.dateMax).toBe(Date.UTC(2025, 6, 1));
    });
    it('full dates set the exact boundary', () => {
      expect(parseSearch('after:2025-06-15').dateMin).toBe(Date.UTC(2025, 5, 15));
      expect(parseSearch('before:2025-06-15').dateMax).toBe(Date.UTC(2025, 5, 15));
    });
    it('invalid dates degrade to free text', () => {
      expect(parseSearch('before:junk').dateMax).toBeNull();
      expect(parseSearch('before:2025-13').dateMax).toBeNull();
      expect(parseSearch('before:junk').text).toEqual(['before:junk']);
    });
  });

  describe('size bounds', () => {
    it('>10mb → exclusive min (plan example)', () => {
      expect(parseSearch('>10mb').sizeMin).toBe(10_000_000 + 1);
    });
    it('<1gb → exclusive max (excludes exactly 1 GB)', () => {
      expect(parseSearch('<1gb').sizeMax).toBe(1_000_000_000 - 1);
    });
    it('>= and <= forms are inclusive', () => {
      expect(parseSearch('>=500kb').sizeMin).toBe(500_000);
      expect(parseSearch('<=2kb').sizeMax).toBe(2_000);
    });
    it('binary units and fractions', () => {
      expect(parseSize('>1.5mib')).toBe(Math.round(1.5 * 1024 * 1024) + 1);
    });
    function parseSize(token: string): number | null {
      const q = parseSearch(token);
      return q.sizeMin ?? q.sizeMax;
    }
    it('bare number with operator is bytes', () => {
      expect(parseSearch('>100').sizeMin).toBe(101);
    });
    it('bounds from multiple tokens tighten (max of mins)', () => {
      const q = parseSearch('>2mb >5mb');
      expect(q.sizeMin).toBe(5_000_001);
    });
    it('unknown units degrade to free text', () => {
      const q = parseSearch('>10xyz');
      expect(q.sizeMin).toBeNull();
      expect(q.sizeMax).toBeNull();
      expect(q.text).toEqual(['>10xyz']);
    });
  });

  describe('resolution bounds (tier 2)', () => {
    it('>12mp → exclusive min on width×height', () => {
      expect(parseSearch('>12mp').pixelMin).toBe(12_000_000 + 1);
    });
    it('<2.5mp → exclusive max', () => {
      expect(parseSearch('<2.5mp').pixelMax).toBe(2_500_000 - 1);
    });
    it('>=2mp and <=2mp are inclusive', () => {
      expect(parseSearch('>=2mp').pixelMin).toBe(2_000_000);
      expect(parseSearch('<=2mp').pixelMax).toBe(2_000_000);
    });
    it('size and resolution bounds are independent fields', () => {
      const q = parseSearch('>10mb >12mp');
      expect(q.sizeMin).toBe(10_000_001);
      expect(q.pixelMin).toBe(12_000_001);
    });
    it('mp lookalike units degrade to free text', () => {
      const q = parseSearch('>12mpx');
      expect(q.pixelMin).toBeNull();
      expect(q.pixelMax).toBeNull();
      expect(q.text).toEqual(['>12mpx']);
    });
  });

  describe('bare numbers', () => {
    it('collect for size / dimensions / year matching', () => {
      expect(parseSearch('2025 800').numbers).toEqual([2025, 800]);
      expect(parseSearch('2025').sizeMin).toBeNull();
    });
  });

  it('unknown key:value degrades to free text — never an error', () => {
    const q = parseSearch('weird:value beach');
    expect(q.text).toEqual(['weird:value', 'beach']);
  });

  it('never throws on hostile input', () => {
    for (const raw of ['::', ':', 'a:b:c', '>mb', '<', 'type:', 'folder:', '\\', '"', '>99999999999999999999gb']) {
      expect(() => parseSearch(raw)).not.toThrow();
    }
  });

  it('exposes the shared metadata cap used by both query paths', () => {
    expect(SEARCH_META_CAP).toBeGreaterThan(0);
  });
});
