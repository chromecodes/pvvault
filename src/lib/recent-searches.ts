/**
 * Recent search strings — persisted in the encrypted DB (Update 5 privacy
 * posture: queries stay in SQLCipher, sync nowhere).
 */
import { getSetting, setSetting } from './db';

const KEY = 'recent_searches';
const MAX = 10;

export async function getRecentSearches(): Promise<string[]> {
  try {
    const raw = await getSetting(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  } catch {
    return [];
  }
}

/** Prepends a query (deduped, newest first, capped at 10); trims empty input. */
export async function addRecentSearch(raw: string): Promise<void> {
  const q = raw.trim().slice(0, 200);
  if (!q) return;
  const prev = await getRecentSearches();
  const next = [q, ...prev.filter((s) => s !== q)].slice(0, MAX);
  await setSetting(KEY, JSON.stringify(next));
}

export async function clearRecentSearches(): Promise<void> {
  await setSetting(KEY, '[]');
}
