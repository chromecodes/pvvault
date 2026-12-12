/**
 * Filter-chip tests from PLAN.md Update 5 UX:
 * "Results header … active filter chips, each removable" — the grammar string
 * stays the source of truth, so removing a chip must rewrite the query string.
 * The invariant the UI relies on: chip.token round-trips through
 * chipKeyForToken back to chip.key (otherwise the tap wouldn't remove it).
 */
import { describe, expect, it } from 'vitest';
import { parseSearch } from '../search-grammar';
import { buildFilterChips, chipKeyForToken } from '../search-chips';

describe('filter chips', () => {
  it('emits chips for every removable token kind', () => {
    const q = parseSearch('type:video fav:true >10mb <1gb after:2025-06 before:2025-07 folder:trip camera:canon >12mp');
    const chips = buildFilterChips(q);
    const keys = chips.map((c) => c.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'type-video',
        'fav',
        'sizeMin',
        'sizeMax',
        'dateMin',
        'dateMax',
        'folder-trip',
        'camera-canon',
        'pixelMin',
      ])
    );
  });

  it('free text produces no chips', () => {
    expect(buildFilterChips(parseSearch('beach sunset'))).toEqual([]);
  });

  it('every chip token round-trips to its own key (removal invariant)', () => {
    const q = parseSearch('type:image fav:false >=2mb <1gb after:2025 before:2026 folder:x camera:y >=2mp <50mp');
    for (const chip of buildFilterChips(q)) {
      expect(chipKeyForToken(chip.token)).toBe(chip.key);
    }
  });

  it('removing the sizeMin chip leaves the other tokens intact', () => {
    // Mirrors the component's removal: drop tokens mapping to the chip key.
    const raw = '>2mb beach after:2025';
    const chips = buildFilterChips(parseSearch(raw));
    const sizeChip = chips.find((c) => c.key === 'sizeMin');
    expect(sizeChip).toBeDefined();
    const next = raw
      .split(/\s+/)
      .filter(Boolean)
      .filter((tok) => chipKeyForToken(tok) !== sizeChip!.key);
    expect(next.join(' ')).toBe('beach after:2025');
  });

  it('maps typed forms to normalized chip keys (plan examples)', () => {
    expect(chipKeyForToken('>2mb')).toBe('sizeMin');
    expect(chipKeyForToken('>=2000001')).toBe('sizeMin');
    expect(chipKeyForToken('after:2025-01')).toBe('dateMin');
    expect(chipKeyForToken('before:2025')).toBe('dateMax');
    expect(chipKeyForToken('type:photo')).toBe('type-image');
    expect(chipKeyForToken('camera:canon')).toBe('camera-canon');
    expect(chipKeyForToken('>12mp')).toBe('pixelMin');
    expect(chipKeyForToken('<2mp')).toBe('pixelMax');
    expect(chipKeyForToken('beach')).toBeNull();
    expect(chipKeyForToken('weird:token')).toBeNull();
  });

  it('renders human labels for pixel bounds', () => {
    const chips = buildFilterChips(parseSearch('>=12.5mp'));
    expect(chips[0]?.label).toBe('≥ 12.5 MP');
  });
});
