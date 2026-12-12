/**
 * Search query builder — turns a parsed SearchQuery into parameterized SQL.
 *
 * Two execution paths, identical result rows (PLAN.md Update 5):
 *  - FTS5 (`tokenize='trigram'`): indexed case-insensitive substring match
 *    for text tokens ≥ 3 chars.
 *  - LIKE: `%token%` fallback for 1–2-char text tokens (trigram tokenizer
 *    cannot index them) and for builds where FTS5 is unavailable.
 *
 * All identifiers are hardcoded; every user value goes in as a bound `?`.
 */
import type { SearchQuery } from './search-grammar';

export interface SearchSql {
  sql: string;
  params: (string | number)[];
  /** true when every text token ran through the FTS index. */
  usedFts: boolean;
}

/** Whitelisted sort columns (mirrors db.ts SORT_SQL). */
const SORT_SQL = {
  dateAdded: 'i.date_added',
  dateTaken: 'COALESCE(i.date_taken, i.date_added)',
  name: 'i.name COLLATE NOCASE',
  size: 'i.size',
} as const;

export type SearchSortField = keyof typeof SORT_SQL;
export type SearchSortDir = 'asc' | 'desc';

interface SearchOptions {
  /** Restrict to one media tab (the UI chip adds `type:` tokens too). */
  type?: 'image' | 'video';
  sortField?: SearchSortField;
  sortDir?: SearchSortDir;
  /** Keyset pagination cursor from the previous page's last row. */
  cursor?: { value: string | number; id: string } | null;
  limit?: number;
}

/**
 * Builds the search over `items i LEFT JOIN folders f`. `ftsAvailable`
 * selects the indexed path for ≥3-char text tokens.
 */
export function buildSearchSql(
  q: SearchQuery,
  ftsAvailable: boolean,
  opts: SearchOptions = {}
): SearchSql {
  const where: string[] = [];
  const params: (string | number)[] = [];
  let usedFts = ftsAvailable;

  // Media type: UI tab scope + `type:` tokens intersect.
  const types = q.types.length > 0 ? q.types : opts.type ? [opts.type] : [];
  if (opts.type && q.types.length > 0) {
    const allowed = q.types.filter((t) => t === opts.type);
    if (allowed.length === 0) {
      // `type:video` typed on the Images tab — contradiction, no rows.
      return { sql: '', params: [], usedFts: false, empty: true } as SearchSql & { empty: true };
    }
    types.length = 0;
    types.push(...allowed);
  }
  if (types.length > 0) {
    where.push(`i.type IN (${types.map(() => '?').join(',')})`);
    params.push(...types);
  }

  // Favorites.
  if (q.fav !== null) {
    where.push('i.favorite = ?');
    params.push(q.fav ? 1 : 0);
  }

  // Size bounds (bytes).
  if (q.sizeMin !== null) {
    where.push('i.size >= ?');
    params.push(q.sizeMin);
  }
  if (q.sizeMax !== null) {
    where.push('i.size <= ?');
    params.push(q.sizeMax);
  }

  // Date window (epoch ms, inclusive/exclusive from the parser).
  if (q.dateMin !== null) {
    where.push('COALESCE(i.date_taken, i.date_added) >= ?');
    params.push(q.dateMin);
  }
  if (q.dateMax !== null) {
    where.push('COALESCE(i.date_taken, i.date_added) < ?');
    params.push(q.dateMax);
  }

  // Bare numbers: size, dimensions, or year of the effective date.
  for (const n of q.numbers) {
    where.push(
      `(i.size = ? OR i.width = ? OR i.height = ? OR ` +
        `CAST(strftime('%Y', COALESCE(i.date_taken, i.date_added) / 1000, 'unixepoch') AS INTEGER) = ?)`
    );
    params.push(n, n, n, n);
  }

  // Folder name substrings (tier-1 field).
  for (const folder of q.folders) {
    where.push(`i.folder_id IN (SELECT id FROM folders WHERE name LIKE ? ESCAPE '\\')`);
    params.push(`%${escapeLike(folder)}%`);
  }

  // Text tokens: FTS when the tokenizer can carry them, LIKE otherwise.
  const ftsTokens = q.text.filter((t) => ftsAvailable && t.length >= 3);
  const likeTokens = q.text.filter((t) => !(ftsAvailable && t.length >= 3));

  if (ftsTokens.length > 0) {
    where.push('i.id IN (SELECT item_id FROM search_fts WHERE search_fts MATCH ?)');
    // A quoted phrase matches the exact substring under the trigram tokenizer.
    params.push(ftsTokens.map((t) => `"${escapeFtsPhrase(t)}"`).join(' '));
  }
  if (likeTokens.length > 0) {
    for (const t of likeTokens) {
      where.push(`(i.name LIKE ? ESCAPE '\\' OR i.ext LIKE ? ESCAPE '\\' OR
        i.folder_id IN (SELECT id FROM folders WHERE name LIKE ? ESCAPE '\\'))`);
      params.push(`%${escapeLike(t)}%`, `%${escapeLike(t)}%`, `%${escapeLike(t)}%`);
    }
  }
  if (q.text.length > 0 && !ftsAvailable) usedFts = false;

  const orderCol = SORT_SQL[opts.sortField ?? 'dateAdded'];
  const dir = (opts.sortDir ?? 'desc') === 'asc' ? 'ASC' : 'DESC';
  const tie = dir === 'ASC' ? '>' : '<';
  let pagination = '';
  if (opts.cursor) {
    where.push(`(${orderCol} ${tie} ? OR (${orderCol} = ? AND i.id ${tie} ?))`);
    params.push(opts.cursor.value, opts.cursor.value, opts.cursor.id);
  }
  pagination = opts.limit ? `LIMIT ${Math.max(1, Math.floor(opts.limit))}` : '';

  const sql =
    `SELECT i.id, i.type, i.name, i.file_path, i.thumb_path, i.mime, i.ext, i.size,
            i.width, i.height, i.duration_ms, i.date_taken, i.date_added,
            i.content_hash, i.folder_id, i.meta_json, i.favorite
     FROM items i
     LEFT JOIN folders f ON f.id = i.folder_id
     ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${orderCol} ${dir}, i.id ${dir}
     ${pagination}`.replace(/\s+/g, ' ');

  return { sql, params, usedFts };
}

/** Escapes LIKE wildcards in user text. */
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Escapes double quotes inside an FTS phrase query. */
function escapeFtsPhrase(s: string): string {
  return s.replace(/"/g, '""');
}
