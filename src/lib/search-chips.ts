/**
 * Filter chips — generated views over a parsed SearchQuery (Update 5). The
 * grammar string stays the source of truth; removing a chip rewrites the
 * query string and re-runs. Pure + UI-free so vitest can round-trip it.
 */
import { formatBytes } from './format';
import { isEmptyQuery, parseSearch, type SearchQuery } from './search-grammar';

export interface FilterChip {
  key: string;
  label: string;
  /** Grammar token removed from the query string when this chip is tapped. */
  token: string;
}

export function buildFilterChips(q: SearchQuery): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const t of q.types) {
    chips.push({
      key: `type-${t}`,
      label: t === 'image' ? 'Images' : 'Videos',
      token: `type:${t === 'image' ? 'image' : 'video'}`,
    });
  }
  if (q.fav !== null) {
    chips.push({
      key: 'fav',
      label: q.fav ? 'Favorites' : 'Not favorites',
      token: `fav:${q.fav ? 'true' : 'false'}`,
    });
  }
  if (q.sizeMin !== null) {
    chips.push({ key: 'sizeMin', label: `≥ ${formatBytes(q.sizeMin)}`, token: `>=${q.sizeMin}` });
  }
  if (q.sizeMax !== null) {
    chips.push({ key: 'sizeMax', label: `≤ ${formatBytes(q.sizeMax)}`, token: `<=${q.sizeMax}` });
  }
  if (q.dateMin !== null) {
    chips.push({
      key: 'dateMin',
      label: `After ${dateLabel(q.dateMin)}`,
      token: `after:${isoDate(q.dateMin)}`,
    });
  }
  if (q.dateMax !== null) {
    chips.push({
      key: 'dateMax',
      label: `Before ${dateLabel(q.dateMax)}`,
      token: `before:${isoDate(q.dateMax)}`,
    });
  }
  for (const folder of q.folders) {
    chips.push({ key: `folder-${folder}`, label: `Folder: ${folder}`, token: `folder:${folder}` });
  }
  return chips;
}

function isoDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dateLabel(ms: number): string {
  const [y, m, d] = isoDate(ms).split('-').map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${d}, ${y}`;
}

/**
 * Maps a raw typed token to the chip key it would produce once parsed
 * (null = free text). Removal matches on this so `>2mb` finds the
 * `>=2000001` chip and `after:2025-01` finds `after:2025-01-01`.
 */
export function chipKeyForToken(token: string): string | null {
  const q = parseSearch(token);
  if (isEmptyQuery(q)) return null;
  const [only] = token.split(/\s+/).filter(Boolean);
  const lower = only.toLowerCase();
  const kv = /^(\w+):(.+)$/.exec(lower);
  if (kv) {
    const [, key] = kv;
    if ((key === 'type' || key === 't') && q.types.length === 1) return `type-${q.types[0]}`;
    if ((key === 'fav' || key === 'favorite') && q.fav !== null) return 'fav';
    if ((key === 'folder' || key === 'in') && q.folders.length === 1) return `folder-${q.folders[0]}`;
    if ((key === 'before' || key === 'after') && (q.dateMin !== null || q.dateMax !== null)) {
      return q.dateMin !== null ? 'dateMin' : 'dateMax';
    }
    return null;
  }
  if (/^(>=?|<=?)\d/.test(lower) && (q.sizeMin !== null || q.sizeMax !== null)) {
    return q.sizeMin !== null ? 'sizeMin' : 'sizeMax';
  }
  return null;
}
