import { AppState } from 'react-native';
import type { NativeMemoryInfo } from './background-keepalive';

/**
 * Memory limiter for background heavy work.
 *
 * Imports, embeddings, story building and enhancement allocate tens of MB
 * per item (full-res JPEG decodes, TFLite tiles, embedding stores). On
 * low-RAM devices — especially with the screen off and the process already
 * at foreground-service priority — that pushes Android's low-memory killer
 * to terminate the app mid-job, losing the queue's in-flight progress.
 *
 * This limiter watches real device memory (native snapshot +
 * `memoryWarning` events) and makes the queues *pause at their next
 * boundary* while the device is pressured, resuming when headroom returns:
 *
 *  - `waitForMemoryHeadroom(owner)` — poll until pressure clears (bounded;
 *    proceeds anyway after `maxWaitMs` so work can't stall forever, and
 *    logs the give-up so diagnostics show it).
 *  - `isMemoryPressured()` — cheap cached check used by tile pacing to park.
 *  - `runWithMemoryBudget(owner, bytes, fn)` — soft cap on concurrently
 *    tracked heavy allocations, scaled to total device RAM.
 *  - `capByMemory(totalBytes, bytesPerItem, hardCap)` — shrink a working
 *    set (story clustering) to what the device can hold.
 *
 * Unknown platforms (no native snapshot): pressure is 'normal' unless the
 * system fires `memoryWarning`, so tests/web/iOS never block.
 *
 * The native/diag backends are loaded lazily (dynamic import, same pattern
 * as db.ts ↔ background-keepalive) so importing this module from vault.ts
 * can't pull the `expo` entry into hosts that load vault without it.
 */

export type PressureLevel = 'normal' | 'elevated' | 'critical';

export interface MemorySnapshot {
  availBytes: number | null;
  totalBytes: number | null;
  thresholdBytes: number | null;
  lowMemory: boolean;
  trimLevel: number | null;
  nativeHeapBytes: number | null;
  /** Snapshot wall-clock ms (may be a fake clock in tests). */
  at: number;
  source: 'native' | 'unknown';
}

export interface WaitOptions {
  maxWaitMs?: number;
  pollMs?: number;
}

const SNAPSHOT_TTL_MS = 1500;
const WARNING_PRESSURE_MS = 30_000;
const DEFAULT_MAX_WAIT_MS = 120_000;
const DEFAULT_POLL_MS = 1000;
const MB = 1024 * 1024;

// ---------- lazy backends ----------

type KeepAliveModule = typeof import('./background-keepalive');
let keepAliveModule: KeepAliveModule | null | undefined;
type DiagModule = typeof import('./diag-log');
let diagModule: DiagModule | null | undefined;

async function loadKeepAlive(): Promise<KeepAliveModule | null> {
  if (keepAliveModule === undefined) {
    try {
      keepAliveModule = await import('./background-keepalive');
    } catch {
      keepAliveModule = null;
    }
  }
  return keepAliveModule;
}

async function logMem(level: 'info' | 'warn', msg: string, data?: Record<string, unknown>): Promise<void> {
  if (diagModule === undefined) {
    try {
      diagModule = await import('./diag-log');
    } catch {
      diagModule = null;
    }
  }
  try {
    diagModule?.diag[level]('memory', msg, data);
  } catch {
    // diagnostics are best-effort only
  }
}

async function nativeDelay(ms: number): Promise<void> {
  const mod = await loadKeepAlive();
  if (mod) {
    await mod.backgroundDelay(ms);
    return;
  }
  await new Promise((r) => setTimeout(r, ms));
}

// ---------- pure helpers (unit-tested) ----------

export function snapshotFromNative(info: NativeMemoryInfo, at: number): MemorySnapshot {
  return {
    availBytes: info.availMemBytes,
    totalBytes: info.totalMemBytes,
    thresholdBytes: info.thresholdBytes,
    lowMemory: info.lowMemory,
    trimLevel: info.trimLevel,
    nativeHeapBytes: info.nativeHeapBytes,
    at,
    source: 'native',
  };
}

export function unknownSnapshot(at: number): MemorySnapshot {
  return {
    availBytes: null,
    totalBytes: null,
    thresholdBytes: null,
    lowMemory: false,
    trimLevel: null,
    nativeHeapBytes: null,
    at,
    source: 'unknown',
  };
}

/**
 * Pressure classification. Native: critical = system low-memory, trim >=
 * RUNNING_CRITICAL (15), or free RAM < 6% of total; elevated = trim >=
 * RUNNING_LOW (10) or free RAM below max(system threshold, 12% of total).
 * A recent `memoryWarning` boosts to at least elevated unless a native
 * snapshot shows clearly healthy RAM (>= 35% free).
 */
export function pressureFromSnapshot(
  snap: MemorySnapshot,
  lastWarningAt: number,
  now: number
): PressureLevel {
  let level: PressureLevel = 'normal';
  if (snap.source === 'native' && snap.availBytes != null && snap.totalBytes != null && snap.totalBytes > 0) {
    const avail = snap.availBytes;
    const total = snap.totalBytes;
    const threshold = snap.thresholdBytes ?? 0;
    if (snap.lowMemory || (snap.trimLevel ?? 0) >= 15 || avail < total * 0.06) {
      level = 'critical';
    } else if ((snap.trimLevel ?? 0) >= 10 || avail < Math.max(threshold, total * 0.12)) {
      level = 'elevated';
    }
  }
  const warningRecent = lastWarningAt > 0 && now - lastWarningAt < WARNING_PRESSURE_MS;
  if (warningRecent && level === 'normal') {
    const healthy =
      snap.source === 'native' &&
      snap.availBytes != null &&
      snap.totalBytes != null &&
      snap.totalBytes > 0 &&
      snap.availBytes >= snap.totalBytes * 0.35;
    if (!healthy) level = 'elevated';
  }
  return level;
}

/** Soft cap on concurrently tracked heavy allocations, scaled to device RAM. */
export function memoryBudgetBytes(totalBytes: number | null): number {
  if (!totalBytes || totalBytes <= 0) return 256 * MB;
  return Math.min(512 * MB, Math.max(128 * MB, Math.floor(totalBytes * 0.3)));
}

/**
 * Shrink a per-item working set to what fits in ~6% of device RAM (with a
 * usability floor). Unknown RAM keeps the caller's hard cap.
 */
export function capByMemory(
  totalBytes: number | null,
  bytesPerItem: number,
  hardCap: number
): number {
  if (!totalBytes || totalBytes <= 0 || bytesPerItem <= 0) return hardCap;
  const allowed = Math.floor(totalBytes * 0.06);
  const byMemory = Math.floor(allowed / bytesPerItem);
  return Math.min(hardCap, Math.max(1000, byMemory));
}

function snapshotSummary(snap: MemorySnapshot): Record<string, unknown> {
  const mb = (b: number | null) => (b == null ? null : Math.round(b / MB));
  return {
    source: snap.source,
    availMb: mb(snap.availBytes),
    totalMb: mb(snap.totalBytes),
    thresholdMb: mb(snap.thresholdBytes),
    lowMemory: snap.lowMemory,
    trimLevel: snap.trimLevel,
    nativeHeapMb: mb(snap.nativeHeapBytes),
  };
}

// ---------- stateful limiter ----------

let lastSnapshot: MemorySnapshot | null = null;
let lastWarningAt = 0;
let initialized = false;
const activeByOwner = new Map<string, number>();
let activeBytes = 0;

/** Idempotent: registers the Android `memoryWarning` listener exactly once. */
export function initMemoryLimiter(): void {
  if (initialized) return;
  initialized = true;
  try {
    AppState?.addEventListener?.('memoryWarning', () => {
      lastWarningAt = Date.now();
      void logMem('warn', 'system memory warning — heavy work pauses at next boundary');
      void getMemorySnapshot(true);
    });
  } catch {
    // no AppState host (tests/web): warning signal simply unavailable
  }
}

function ensureInit(): void {
  initMemoryLimiter();
}

export async function getMemorySnapshot(force = false): Promise<MemorySnapshot> {
  ensureInit();
  const now = Date.now();
  if (!force && lastSnapshot && now - lastSnapshot.at < SNAPSHOT_TTL_MS) {
    return lastSnapshot;
  }
  let snap = unknownSnapshot(now);
  const mod = await loadKeepAlive();
  const info = mod ? await mod.readMemoryAsync() : null;
  if (info) snap = snapshotFromNative(info, now);
  lastSnapshot = snap;
  return snap;
}

export async function getPressureLevel(force = false): Promise<PressureLevel> {
  const snap = await getMemorySnapshot(force);
  return pressureFromSnapshot(snap, lastWarningAt, Date.now());
}

/** Last-known pressure without touching the native side (pacing-hot-path safe). */
export function getLastKnownPressure(): PressureLevel {
  if (!lastSnapshot) {
    return lastWarningAt > 0 && Date.now() - lastWarningAt < WARNING_PRESSURE_MS
      ? 'elevated'
      : 'normal';
  }
  return pressureFromSnapshot(lastSnapshot, lastWarningAt, Date.now());
}

export async function isMemoryPressured(force = false): Promise<boolean> {
  return (await getPressureLevel(force)) !== 'normal';
}

/**
 * Poll until device memory is no longer pressured. Returns true when
 * headroom returned, false when `maxWaitMs` elapsed first (caller proceeds
 * anyway — a permanently pressured device must not stall a queue forever —
 * and the give-up is logged). Waits accumulate nominal poll time, not wall
 * time, so native-delay overshoot under background suspend can't spin.
 */
export async function waitForMemoryHeadroom(
  owner: string,
  opts: WaitOptions = {}
): Promise<boolean> {
  ensureInit();
  const maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  let snap = await getMemorySnapshot();
  let level = pressureFromSnapshot(snap, lastWarningAt, Date.now());
  if (level === 'normal') return true;
  void logMem('warn', `headroom wait start (${owner})`, {
    level,
    ...snapshotSummary(snap),
  });
  let waited = 0;
  while (level !== 'normal' && waited < maxWaitMs) {
    await nativeDelay(pollMs);
    waited += pollMs;
    snap = await getMemorySnapshot(true);
    level = pressureFromSnapshot(snap, lastWarningAt, Date.now());
  }
  if (level === 'normal') {
    void logMem('info', `headroom restored (${owner}) after ~${waited}ms`, {
      ...snapshotSummary(snap),
    });
    return true;
  }
  void logMem('warn', `headroom wait timed out (${owner}) — proceeding`, {
    waitedMs: waited,
    level,
    ...snapshotSummary(snap),
  });
  return false;
}

/**
 * Run `fn` while tracking `estimatedBytes` against the device-scaled soft
 * budget ({@link memoryBudgetBytes}). Waits (bounded by `maxWaitMs`) while
 * tracked allocations would exceed the budget, then proceeds regardless —
 * the budget serializes big overlaps, it never deadlocks work.
 */
export async function runWithMemoryBudget<T>(
  owner: string,
  estimatedBytes: number,
  fn: () => Promise<T>,
  opts: WaitOptions = {}
): Promise<T> {
  ensureInit();
  const maxWaitMs = opts.maxWaitMs ?? 30_000;
  const pollMs = opts.pollMs ?? 500;
  let waited = 0;
  for (;;) {
    const snap = await getMemorySnapshot();
    const budget = memoryBudgetBytes(snap.totalBytes);
    if (activeBytes + estimatedBytes <= budget || waited > maxWaitMs) break;
    await nativeDelay(pollMs);
    waited += pollMs;
  }
  activeByOwner.set(owner, (activeByOwner.get(owner) ?? 0) + estimatedBytes);
  activeBytes += estimatedBytes;
  try {
    return await fn();
  } finally {
    const left = Math.max(0, (activeByOwner.get(owner) ?? 0) - estimatedBytes);
    if (left === 0) activeByOwner.delete(owner);
    else activeByOwner.set(owner, left);
    activeBytes = Math.max(0, activeBytes - estimatedBytes);
  }
}

export function getActiveMemoryBytes(): number {
  return activeBytes;
}

/** Test hook: clear snapshot/warning/budget state and re-arm lazy init. */
export function resetMemoryLimiterForTest(): void {
  lastSnapshot = null;
  lastWarningAt = 0;
  initialized = false;
  activeByOwner.clear();
  activeBytes = 0;
}
