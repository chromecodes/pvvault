/**
 * In-vault search grammar — pure parser + SQL builder (no UI, no db imports).
 *
 * Grammar (Update 5, PLAN.md):
 *  - free text: case-insensitive substring across tier-1 fields
 *  - `type:image|video` (also `type:photo` / `type:vid`)
 *  - `folder:<name>` — items whose folder name contains the text
 *  - `fav:true|false` (also `favorite:`)
 *  - `before:<date>` / `after:<date>` — `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`
 *  - `>10mb` / `<1gb` / `>500kb` — size bounds (bare number = bytes)
 *  - bare numbers: match size, width/height, or year
 * Unknown `key:value` tokens degrade to free text — never an error.
 */

export interface SearchQuery {
  /** Substring(s) to match across name/ext/folder text. */
  text: string[];
  /** Whitelisted media-type filter (chips + `type:` token). */
  types: ('image' | 'video')[];
  /** `folder:name` tokens — name substring, case-insensitive. */
  folders: string[];
  /** `fav:true` / `fav:false`. */
  fav: boolean | null;
  /** Size bounds in bytes. */
  sizeMin: number | null;
  sizeMax: number | null;
  /** Time window as epoch ms bounds (null = unbounded). */
  dateMin: number | null;
  dateMax: number | null;
  /** Bare numeric tokens (match size, dimensions, or year). */
  numbers: number[];
}

/** Byte units accepted by `>10mb`-style tokens. */
const SIZE_UNITS: Record<string, number> = {
  b: 1,
  kb: 1000,
  kib: 1024,
  mb: 1000 ** 2,
  mib: 1024 ** 2,
  gb: 1000 ** 3,
  gib: 1024 ** 3,
};

const TYPE_ALIASES: Record<string, 'image' | 'video'> = {
  image: 'image',
  images: 'image',
  photo: 'image',
  photos: 'image',
  pic: 'image',
  pics: 'image',
  video: 'video',
  videos: 'video',
  vid: 'video',
  vids: 'video',
  movie: 'video',
  movies: 'video',
};

const FAV_TRUE = new Set(['true', '1', 'yes', 'y', 'star', 'fav', 'on']);
const FAV_FALSE = new Set(['false', '0', 'no', 'n', 'off', 'unfav']);

/** Parses a `YYYY[-MM[-DD]]` date into an inclusive [minMs, maxMs) pair. */
function parseDateWindow(value: string): [number, number] | null {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : 1;
  const day = m[3] ? Number(m[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const min = Date.UTC(year, month - 1, day);
  if (Number.isNaN(min)) return null;
  const max =
    m[3] !== undefined
      ? min + 24 * 3600 * 1000
      : m[2] !== undefined
        ? Date.UTC(year, month, 1)
        : Date.UTC(year + 1, 0, 1);
  return [min, max];
}

/** Parses `10`, `10mb`, `1.5gib` into bytes; null if malformed. */
function parseSize(value: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/i.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 0) return null;
  const unit = m[2].toLowerCase();
  if (unit === '') return Math.round(n);
  const mult = SIZE_UNITS[unit];
  return mult ? Math.round(n * mult) : null;
}

/**
 * Parses a raw search string. Total function: unknown tokens become free
 * text, empty input yields an empty query.
 */
export function parseSearch(raw: string): SearchQuery {
  const q: SearchQuery = {
    text: [],
    types: [],
    folders: [],
    fav: null,
    sizeMin: null,
    sizeMax: null,
    dateMin: null,
    dateMax: null,
    numbers: [],
  };

  for (const token of raw.split(/\s+/).filter(Boolean)) {
    const lower = token.toLowerCase();

    const kv = /^(\w+):(.+)$/.exec(lower);
    if (kv) {
      const [, key, value] = kv;
      if (key === 'type' || key === 't') {
        const t = TYPE_ALIASES[value];
        if (t && !q.types.includes(t)) q.types.push(t);
        else q.text.push(token);
        continue;
      }
      if (key === 'folder' || key === 'in') {
        q.folders.push(value);
        continue;
      }
      if (key === 'fav' || key === 'favorite') {
        if (FAV_TRUE.has(value)) q.fav = true;
        else if (FAV_FALSE.has(value)) q.fav = false;
        else q.text.push(token);
        continue;
      }
      if (key === 'before' || key === 'after') {
        const window = parseDateWindow(value);
        if (window) {
          // Inclusive-start / exclusive-end: `after:2025-06 before:2025-07`
          // brackets exactly June 2025.
          if (key === 'before') q.dateMax = Math.min(q.dateMax ?? Infinity, window[0]);
          else q.dateMin = Math.max(q.dateMin ?? -Infinity, window[0]);
          continue;
        }
        q.text.push(token);
        continue;
      }
      // Unknown key:value — degrade to free text.
      q.text.push(token);
      continue;
    }

    // Size bounds: >10mb, <1.5gib, >=2kb, <=500b
    const bound = /^(>=?|<=?)(\d+(?:\.\d+)?)([a-z]*)$/i.exec(token);
    if (bound) {
      const bytes = parseSize(`${bound[2]}${bound[3]}`);
      if (bytes !== null) {
        if (bound[1] === '>' || bound[1] === '>=') {
          const min = bound[1] === '>' ? bytes + 1 : bytes;
          q.sizeMin = Math.max(q.sizeMin ?? -Infinity, min);
        } else {
          const max = bound[1] === '<' ? bytes - 1 : bytes;
          q.sizeMax = Math.min(q.sizeMax ?? Infinity, max);
        }
        continue;
      }
    }

    // Bare number: size, width/height, or year.
    if (/^\d+$/.test(token)) {
      q.numbers.push(Number(token));
      continue;
    }

    q.text.push(token);
  }

  return q;
}

export function isEmptyQuery(q: SearchQuery): boolean {
  return (
    q.text.length === 0 &&
    q.types.length === 0 &&
    q.folders.length === 0 &&
    q.fav === null &&
    q.sizeMin === null &&
    q.sizeMax === null &&
    q.dateMin === null &&
    q.dateMax === null &&
    q.numbers.length === 0
  );
}
