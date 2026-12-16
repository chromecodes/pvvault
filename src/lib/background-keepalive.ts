/**
 * Background keep-alive coordinator.
 *
 * Android kills/freezes a backgrounded React Native process unless a
 * foreground service holds it up. The queues (import pump, embedding sweep,
 * search backfill, story build/encode, batch + viewer enhance) *acquire*
 * this coordinator for the duration of their work; the first holder starts
 * the `BackgroundKeepAlive` foreground service (dataSync type + partial
 * wakelock + persistent progress notification) and the last release stops
 * it. While it runs, callers may ignore `AppState !== 'active'` pause gates
 * via {@link isKeepAliveRunning}.
 *
 * Fail-soft by contract: on web/tests/iOS (no native module) or when
 * Android refuses the start (background-start restrictions), every call is
 * a no-op and work continues foreground-only, exactly as before.
 */

import { requireNativeModule } from 'expo';

export type KeepAliveHolder =
  | 'import'
  | 'embeddings'
  | 'search-index'
  | 'upscale'
  | 'story-build'
  | 'story-encode'
  | 'viewer-enhance'
  | 'video-transcode';

export interface KeepAliveStatus {
  /** Notification text, e.g. "Importing IMG_2024.jpg". */
  label: string;
  /** 0..1, or null/undefined for indeterminate. Clamped at this boundary. */
  progress?: number | null;
}

const DEFAULT_LABELS: Record<KeepAliveHolder, string> = {
  import: 'Importing archives…',
  embeddings: 'Indexing images…',
  'search-index': 'Indexing search…',
  upscale: 'Enhancing images…',
  'story-build': 'Building stories…',
  'story-encode': 'Building story video…',
  'viewer-enhance': 'Enhancing image…',
  'video-transcode': 'Transcoding video…',
};

/** Raw device-memory map from the native `readMemoryAsync` (all byte counts). */
export interface NativeMemoryInfo {
  availMemBytes: number;
  totalMemBytes: number;
  thresholdBytes: number;
  lowMemory: boolean;
  trimLevel: number;
  importance: number;
  nativeHeapBytes: number;
}

interface NativeKeepAlive {
  startAsync: (options: { title?: string; text?: string }) => Promise<{ started: boolean }>;
  updateAsync: (options: {
    title?: string;
    text?: string;
    progress?: number | null;
  }) => Promise<unknown>;
  stopAsync: () => Promise<unknown>;
  isRunningAsync: () => Promise<boolean>;
  readMemoryAsync?: () => Promise<NativeMemoryInfo>;
  delayAsync: (ms: number) => Promise<unknown>;
  openBatteryExemptionAsync: () => Promise<{ exempt: boolean; opened: boolean }>;
  openNotificationSettingsAsync: () => Promise<{ opened: boolean }>;
  addListener: (
    event: string,
    cb: (ev: { reason?: string }) => void
  ) => { remove: () => void };
}

const NOTIFICATION_TITLE = 'PVVault';
const UPDATE_THROTTLE_MS = 800;

let nativeModule: NativeKeepAlive | null | undefined; // undefined = not probed yet

function getNative(): NativeKeepAlive | null {
  if (nativeModule === undefined) {
    try {
      const mod = requireNativeModule('BackgroundKeepAlive') as NativeKeepAlive | null;
      nativeModule = mod && typeof mod.startAsync === 'function' ? mod : null;
    } catch {
      nativeModule = null;
    }
    if (nativeModule) attachStoppedListener(nativeModule);
  }
  return nativeModule;
}

function logInfo(msg: string, data?: Record<string, unknown>): void {
  try {
    // Lazy require: diag-log imports db, db imports this module — a static
    // import here would close a cycle that can observe partial exports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('./diag-log') as typeof import('./diag-log');
    mod.diag.info('keepalive', msg, data);
  } catch {
    // diagnostics are best-effort only
  }
}

// ---------- state ----------

const counts = new Map<KeepAliveHolder, number>();
const statuses = new Map<KeepAliveHolder, KeepAliveStatus & { at: number }>();
let runningMirror = false;
let startInFlight: Promise<void> | null = null;
let nativeChain: Promise<unknown> = Promise.resolve();
let lastSentAt = 0;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
const stoppedListeners = new Set<(reason: string) => void>();

function attachStoppedListener(native: NativeKeepAlive): void {
  try {
    native.addListener('onKeepAliveStopped', (ev) => {
      const reason = ev.reason || 'stopped';
      runningMirror = false;
      logInfo(`service stopped (${reason})`, { holders: [...counts.keys()] });
      for (const cb of stoppedListeners) {
        try {
          cb(reason);
        } catch {
          // listener errors never break other listeners
        }
      }
    });
  } catch {
    // older native build without the event: syncKeepAliveState() still works
  }
}

function clampProgress(p: number | null | undefined): number | null {
  if (p == null || !Number.isFinite(p)) return null;
  return Math.min(1, Math.max(0, p));
}

function displayStatus(): KeepAliveStatus {
  let best: (KeepAliveStatus & { at: number }) | null = null;
  for (const s of statuses.values()) {
    if (!best || s.at > best.at) best = s;
  }
  return best ?? { label: 'Working in the background…' };
}

function chainOp<T>(op: () => Promise<T>): Promise<T> {
  const run = nativeChain.then(
    () => op(),
    () => op()
  );
  nativeChain = run.catch(() => {});
  return run;
}

function ensureStarted(): Promise<void> {
  if (runningMirror) return Promise.resolve();
  if (startInFlight) return startInFlight;
  const native = getNative();
  if (!native) return Promise.resolve();
  const status = displayStatus();
  startInFlight = chainOp(async () => {
    try {
      await native.startAsync({ title: NOTIFICATION_TITLE, text: status.label });
      runningMirror = true;
      lastSentAt = Date.now();
      logInfo('service started', { holders: [...counts.keys()] });
    } catch (e) {
      runningMirror = false;
      logInfo(`service start refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }).then(
    () => {
      startInFlight = null;
    },
    () => {
      startInFlight = null;
    }
  );
  return startInFlight;
}

function sendUpdateNow(): void {
  lastSentAt = Date.now();
  const native = getNative();
  if (!native || !runningMirror) return;
  const status = displayStatus();
  const progress = clampProgress(status.progress);
  native
    .updateAsync({
      title: NOTIFICATION_TITLE,
      text: status.label,
      progress: progress == null ? null : Math.round(progress * 100),
    })
    .catch((e: unknown) => {
      runningMirror = false;
      logInfo(`service update refused: ${e instanceof Error ? e.message : String(e)}`);
    });
}

function scheduleUpdate(): void {
  if (!runningMirror) return;
  const wait = UPDATE_THROTTLE_MS - (Date.now() - lastSentAt);
  if (wait <= 0) {
    sendUpdateNow();
    return;
  }
  if (pendingTimer) return;
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    sendUpdateNow();
  }, wait);
}

// ---------- public API ----------

/** Synchronous mirror of the native service state (updated on start/stop/timeout). */
export function isKeepAliveRunning(): boolean {
  return runningMirror;
}

/**
 * One device-memory snapshot from the native side, or null when unavailable
 * (older build without `readMemoryAsync`, non-Android, tests). Fail-soft:
 * never throws — callers treat null as "unknown, don't block".
 */
export async function readMemoryAsync(): Promise<NativeMemoryInfo | null> {
  const native = getNative();
  if (!native?.readMemoryAsync) return null;
  try {
    const info = await native.readMemoryAsync();
    if (!info || typeof info.availMemBytes !== 'number') return null;
    return info;
  } catch {
    return null;
  }
}

/** Reconcile the mirror with the native side (call when returning to foreground). */
export async function syncKeepAliveState(): Promise<boolean> {
  const native = getNative();
  if (!native) return runningMirror;
  try {
    runningMirror = await native.isRunningAsync();
  } catch {
    // keep the mirror
  }
  return runningMirror;
}

export function subscribeKeepAliveStopped(cb: (reason: string) => void): () => void {
  // Probing attaches the native listener that fans out to subscribers.
  getNative();
  stoppedListeners.add(cb);
  return () => {
    stoppedListeners.delete(cb);
  };
}

/**
 * Acquire a hold on background execution. Idempotent per holder with
 * refcounting: nested acquires (e.g. embedding sweep inside the import
 * pump) start the service once and only the final release stops it.
 */
export async function acquireKeepAlive(
  holder: KeepAliveHolder,
  status?: KeepAliveStatus
): Promise<void> {
  counts.set(holder, (counts.get(holder) ?? 0) + 1);
  statuses.set(holder, {
    label: status?.label || DEFAULT_LABELS[holder],
    progress: clampProgress(status?.progress),
    at: Date.now(),
  });
  if (runningMirror) {
    scheduleUpdate();
    return;
  }
  await ensureStarted();
  if (runningMirror) sendUpdateNow();
}

/** Release a hold previously acquired with {@link acquireKeepAlive}. */
export async function releaseKeepAlive(holder: KeepAliveHolder): Promise<void> {
  const current = counts.get(holder) ?? 0;
  if (current === 0) return; // never held (or already released): no-op
  if (current === 1) {
    counts.delete(holder);
    statuses.delete(holder);
  } else {
    counts.set(holder, current - 1);
    return;
  }
  if (counts.size > 0) {
    // Another holder still working: refresh the notification text.
    sendUpdateNow();
    return;
  }
  statuses.clear();
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  runningMirror = false;
  const native = getNative();
  if (!native) return;
  await chainOp(async () => {
    try {
      await native.stopAsync();
      logInfo('service stopped (holders drained)');
    } catch (e) {
      logInfo(`service stop failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }).catch(() => {});
}

/** Update the notification text/progress for a held {@link KeepAliveHolder} (throttled). */
export function updateKeepAlive(holder: KeepAliveHolder, status: KeepAliveStatus): void {
  if (!counts.has(holder)) return;
  statuses.set(holder, {
    label: status.label,
    progress: clampProgress(status.progress),
    at: Date.now(),
  });
  scheduleUpdate();
}

/** Run `fn` while holding background execution; always releases afterwards. */
export async function withKeepAlive<T>(
  holder: KeepAliveHolder,
  status: KeepAliveStatus,
  fn: () => Promise<T>
): Promise<T> {
  await acquireKeepAlive(holder, status);
  try {
    return await fn();
  } finally {
    await releaseKeepAlive(holder);
  }
}

/**
 * Sleep that resolves even while the activity is paused: uses the native
 * module's thread-pool delay when available, JS timers otherwise.
 */
export async function backgroundDelay(ms: number): Promise<void> {
  const wait = Math.max(0, Math.floor(ms) || 0);
  if (wait === 0) return;
  const native = getNative();
  if (native) {
    try {
      await native.delayAsync(wait);
      return;
    } catch {
      // fall through to the timer
    }
  }
  await new Promise((r) => setTimeout(r, wait));
}

/** Opens the system battery-optimization exemption dialog (Settings button). */
export async function openBatteryExemption(): Promise<{ exempt: boolean; opened: boolean } | null> {
  const native = getNative();
  if (!native) return null;
  try {
    return await native.openBatteryExemptionAsync();
  } catch (e) {
    logInfo(`battery exemption screen failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** Opens PVVault's notification settings (grant POST_NOTIFICATIONS on Android 13+). */
export async function openNotificationSettings(): Promise<boolean> {
  const native = getNative();
  if (!native) return false;
  try {
    const result = await native.openNotificationSettingsAsync();
    return result.opened;
  } catch (e) {
    logInfo(`notification settings screen failed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/** Test hook: forget the probed native module so the next call re-probes (mocks). */
export function resetKeepAliveForTest(): void {
  nativeModule = undefined;
  counts.clear();
  statuses.clear();
  stoppedListeners.clear();
  runningMirror = false;
  startInFlight = null;
  nativeChain = Promise.resolve();
  lastSentAt = 0;
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}
