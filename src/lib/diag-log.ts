import { AppState, type AppStateStatus } from 'react-native';
import { Directory } from 'expo-file-system';
import { getNativeVersionInfo } from './apk-updates';
import { getSetting, insertDiagRows, pruneDiag, setSetting, type DiagRow } from './db';

/**
 * On-device flight recorder.
 *
 * Persists a rolling activity log (navigation, loads, queue transitions,
 * lifecycle, crashes, JS-timer heartbeat) into the encrypted DB so that after
 * a gray screen / crash / kill the user can export exactly what happened.
 *
 * Design:
 *  - Every entry goes into an in-memory ring buffer immediately (works even
 *    before the DB opens / while the DB is stuck).
 *  - A batcher flushes the ring into the DB every 3s, on background, on any
 *    error, and on init. If the DB is the thing that's stuck, the missing
 *    rows themselves are evidence (the ring survives in memory until the
 *    process dies; a heartbeat gap + missing rows narrows the stall window).
 *  - A 15s heartbeat (seq + wall clock) makes JS-thread stalls and timer
 *    hangs directly visible: a missing run of heartbeats brackets the freeze.
 *  - Retention: the DB keeps the last 2000 rows.
 */

export type DiagLevel = 'i' | 'w' | 'e';

export interface DiagEntry {
  ts: number;
  lvl: DiagLevel;
  tag: string;
  msg: string;
  route?: string;
  data?: Record<string, unknown>;
}

const RING_MAX = 600;
const DB_KEEP = 2000;
const FLUSH_MS = 3000;
const HEARTBEAT_MS = 15000;
const HEARTBEAT_STALL_MS = 45000;

const ring: DiagEntry[] = [];
let pending: DiagEntry[] = [];
let route = '(boot)';
let started = false;
let lastHeartbeat = 0;
let heartbeatSeq = 0;
let bootInfo = '';
let flushedOk = true;

/** The screen the user is on; attached to every entry automatically. */
export function setDiagRoute(r: string): void {
  if (r && r !== route) {
    route = r;
    diag.info('nav', `→ ${r}`);
  }
}

export function currentDiagRoute(): string {
  return route;
}

function push(lvl: DiagLevel, tag: string, msg: string, data?: Record<string, unknown>): void {
  const entry: DiagEntry = { ts: Date.now(), lvl, tag, msg, route };
  if (data) entry.data = data;
  ring.push(entry);
  if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
  pending.push(entry);

  // Errors flush immediately — they may be the last thing we can record.
  if (lvl === 'e' || tag === 'crash' || tag === 'lifecycle') void flush('trigger');
}

export const diag = {
  info: (tag: string, msg: string, data?: Record<string, unknown>) => push('i', tag, msg, data),
  warn: (tag: string, msg: string, data?: Record<string, unknown>) => push('w', tag, msg, data),
  error: (tag: string, msg: string, data?: Record<string, unknown>) => push('e', tag, msg, data),
};

/**
 * Times an async operation: logs `<tag>.start` / `<tag>.end` (with duration)
 * or `<tag>.fail`. Loads that start but never end are the gray-screen
 * evidence we are hunting.
 */
export async function diagSpan<T>(
  tag: string,
  what: string,
  data: Record<string, unknown> | undefined,
  op: () => Promise<T>
): Promise<T> {
  const t0 = Date.now();
  diag.info(tag, `${what} · start`, data);
  try {
    const result = await op();
    diag.info(tag, `${what} · end`, { ...data, ms: Date.now() - t0 });
    return result;
  } catch (e) {
    diag.error(tag, `${what} · fail`, { ...data, ms: Date.now() - t0, error: String(e) });
    throw e;
  }
}

// ---------- persistence ----------

async function flush(reason: string): Promise<void> {
  if (pending.length === 0) return;
  const batch = pending.splice(0, pending.length);
  try {
    await insertDiagRows(batch);
    if (!flushedOk) {
      flushedOk = true;
    }
  } catch (e) {
    // DB write failed — put the rows back at the front so a later flush
    // retries them; cap the backlog so a stuck DB cannot grow it forever.
    flushedOk = false;
    pending = batch.concat(pending).slice(-RING_MAX);
    if (__DEV__) console.warn('diag flush failed', reason, e);
  }
}

async function pruneIfNeeded(): Promise<void> {
  try {
    await pruneDiag(DB_KEEP);
  } catch {
    // non-fatal
  }
}

// ---------- global handlers ----------

function installErrorHandlers(): void {
  // RN global error handler — catches render errors and fatal JS exceptions.
  const prev = ErrorUtils.getGlobalHandler?.();
  ErrorUtils.setGlobalHandler?.((error, isFatal) => {
    diag.error('crash', `${isFatal ? 'FATAL' : 'error'}: ${error?.message ?? String(error)}`, {
      stack: error?.stack?.split('\n').slice(0, 12).join(' | '),
      route,
    });
    // Fire-and-forget: give the flush one tick to land before the default
    // handler (which may tear the JS context down) runs.
    void flush('crash');
    prev?.(error, isFatal);
  });
}

function onAppState(state: AppStateStatus): void {
  if (state === 'active') {
    diag.info('lifecycle', 'app active');
  } else {
    diag.info('lifecycle', `app ${state}`);
    // Persist now — a kill can follow a backgrounding at any moment.
    void flush('background');
  }
}

function onMemoryWarning(): void {
  diag.warn('lifecycle', 'memory warning (Android low memory)');
  void flush('memory');
}

// ---------- init ----------

export async function initDiagnostics(): Promise<void> {
  if (started) return;
  started = true;

  const version = await getNativeVersionInfo().catch(() => null);
  bootInfo = `v${version?.versionName ?? '?'} (code ${version?.versionCode ?? '?'})`;

  installErrorHandlers();

  diag.info('lifecycle', `boot ${bootInfo}`);

  const sub = AppState.addEventListener('change', onAppState);
  // AppState 'memoryWarning' is Android-only and documented on AppState.
  const memSub = AppState.addEventListener('memoryWarning', onMemoryWarning);

  // Never-registered-cleanup is intentional: the recorder lives for the whole
  // process, like the log it keeps. (One listener pair, one interval each.)
  void sub;
  void memSub;

  // Heartbeat: proves the JS timers loop is alive. A gap of missed beats is
  // the fingerprint of a stalled thread / paused timers / ANR.
  lastHeartbeat = Date.now();
  setInterval(() => {
    const now = Date.now();
    const gap = now - lastHeartbeat;
    lastHeartbeat = now;
    heartbeatSeq += 1;
    if (gap > HEARTBEAT_STALL_MS) {
      diag.warn('heartbeat', `timer stall: ${Math.round(gap / 1000)}s since previous beat`, {
        seq: heartbeatSeq,
      });
    } else {
      diag.info('heartbeat', `beat ${heartbeatSeq}`, { gapMs: gap });
    }
  }, HEARTBEAT_MS);

  setInterval(() => {
    void flush('interval');
    void pruneIfNeeded();
  }, FLUSH_MS);

  // Flush whatever a previous process left unflushed + prune.
  void flush('init');
  void pruneIfNeeded();
}

// ---------- export ----------

export function ringSnapshot(): DiagEntry[] {
  return [...ring];
}

const SAVE_DIR_KEY = 'diagnostics.saveDirUri';

/**
 * Log-reading pathway (1.4.4): writes the diagnostics export to a
 * user-picked folder (SAF — e.g. Downloads), persisted across saves. A file
 * in shared storage (Downloads) can be pulled off the device with plain
 * `adb pull` — no root, no debuggable build, no share-sheet dance. (Writing
 * to the app-specific external dir instead is blocked by expo-file-system's
 * permission layer: "Missing 'READ' permission".) Each save gets a fresh
 * timestamped filename so no delete/overwrite permission is needed.
 * Resolves the saved file's uri.
 */
export async function saveDiagnosticsToExternalFile(): Promise<string> {
  let dir: Directory | null = null;
  const savedUri = await getSetting(SAVE_DIR_KEY).catch(() => null);
  if (savedUri) {
    try {
      const candidate = new Directory(savedUri);
      if (candidate.exists) dir = candidate;
    } catch {
      dir = null;
    }
    if (!dir) await setSetting(SAVE_DIR_KEY, '').catch(() => {});
  }
  if (!dir) {
    dir = await Directory.pickDirectoryAsync();
    await setSetting(SAVE_DIR_KEY, dir.uri).catch(() => {});
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = dir.createFile(`pvvault-diag-${stamp}.log`, 'text/plain');
  const text = `PVVault diagnostics export\n\n${await exportDiagnostics()}`;
  await file.write(text);
  diag.info('storage', 'diagnostics saved to folder file', { uri: file.uri });
  return file.uri;
}

export async function exportDiagnostics(): Promise<string> {
  // Latest entries from the DB (which may contain more history than the ring)
  // fall back to the ring if the DB read fails.
  let rows: DiagRow[];
  try {
    const { recentDiag } = await import('./db');
    rows = await recentDiag(1000);
  } catch {
    rows = [];
  }
  const entries: DiagEntry[] =
    rows.length > 0
      ? rows.map((r) => ({
          ts: r.ts,
          lvl: r.lvl as DiagLevel,
          tag: r.tag,
          msg: r.msg,
          route: r.route ?? undefined,
          data: r.data ? (JSON.parse(r.data) as Record<string, unknown>) : undefined,
        }))
      : ringSnapshot();

  return entries
    .map((e) => {
      const time = new Date(e.ts).toISOString();
      const routePart = e.route ? ` [${e.route}]` : '';
      const dataPart = e.data ? ` ${JSON.stringify(e.data)}` : '';
      return `${time} ${e.lvl.toUpperCase()} ${e.tag}${routePart}: ${e.msg}${dataPart}`;
    })
    .join('\n');
}
