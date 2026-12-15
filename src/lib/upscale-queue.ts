import { create } from 'zustand';
import { AppState, type AppStateStatus } from 'react-native';
import { File } from 'expo-file-system';
import { randomId } from './crypto';
import { getDb, getSetting, setSetting } from './db';
import { diag } from './diag-log';
import {
  upscaleOutputBudget,
  UpscaleAbortedError,
  UpscaleTooLargeError,
  eligibility,
  pacingDelayMs,
  runnerDecision,
  type EligibleItem,
  type RunnerInputs,
} from './upscale-core';
import { upscaleImage, upscaledOutputExists, UPSCALED_DIR } from './upscale';
import { readThermal } from './thermal';
import {
  acquireKeepAlive,
  isKeepAliveRunning,
  releaseKeepAlive,
  updateKeepAlive,
} from './background-keepalive';
import { isMemoryPressured } from './memory-limiter';
import { applyLaunchQueueRecovery } from './queue-launch';
import { useVaultStore } from './store';
import type { VaultItem } from './types';

/**
 * Scheduled batch upscaling (v1.2 phase 3) — the import-queue pattern
 * applied to enhancement.
 *
 * - Strictly one image at a time, one tile at a time (`upscaleImage` core).
 * - Persisted in the encrypted DB (v14 `upscale_queue`); a killed app
 *   re-queues `running` rows on next launch; finished outputs already in
 *   `cache/upscaled/` are detected and skipped.
 * - The runner never overlaps heavy phases: imports → embeddings → enhance,
 *   drained strictly in that order (preemption ladder, table-driven in
 *   upscale-core and covered by unit tests).
 * - Background-capable: while a job runs, the runner holds the foreground
 *   service (see background-keepalive), so enhancement continues after the
 *   app is backgrounded/screen-off. The hold spans the whole runner session
 *   — releasing between jobs would let Android refuse a background restart
 *   of the service. If the service cannot start, the runner falls back to
 *   pausing at the next tile boundary until the next foreground kick.
 * - Thermal pacing between tiles via the optional native module; graceful
 *   fallback to plain yields when it is missing.
 * - Enqueue dedupes by (item_id, scale); pending jobs capped at 200.
 * - Settings keys (see DEFAULTS): window mode + hours, charging-only
 *   (deferred until expo-battery), auto-enqueue, pending cap.
 */

export type UpscaleJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled';

export interface UpscaleJob {
  id: string;
  itemId: string;
  srcName: string;
  srcWidth: number | null;
  srcHeight: number | null;
  scale: number;
  status: UpscaleJobStatus;
  tilesDone: number;
  tilesTotal: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

interface UpscaleQueueRow {
  id: string;
  item_id: string;
  src_name: string;
  src_width: number | null;
  src_height: number | null;
  scale: number;
  status: UpscaleJobStatus;
  tiles_done: number;
  tiles_total: number;
  error: string | null;
  /** Persisted user cancel intent (kills between request and status update). */
  cancel_requested: number;
  created_at: number;
  updated_at: number;
}

export interface UpscaleQueueLive {
  jobId: string;
  itemId: string;
  tilesDone: number;
  tilesTotal: number;
}

interface UpscaleQueueState {
  jobs: UpscaleJob[];
  active: boolean;
  live: UpscaleQueueLive | null;
  refresh: () => Promise<void>;
}

export const useUpscaleQueueStore = create<UpscaleQueueState>((set) => ({
  jobs: [],
  active: false,
  live: null,
  refresh: async () => {
    const jobs = await listJobs();
    set({
      jobs,
      active: jobs.some((j) => j.status === 'queued' || j.status === 'running'),
    });
  },
}));

// ---------- settings ----------

export interface EnhanceSettings {
  /** 'anytime' | 'night' — night uses windowStart..windowEnd (minutes-of-day). */
  windowMode: 'anytime' | 'night';
  windowStart: number;
  windowEnd: number;
  /** Feature deferred until expo-battery ships; always false today. */
  chargingOnly: boolean;
  /** Auto-enqueue images < AUTO_ENQUEUE_MAX_PIXELS after their embedding pass. */
  autoEnqueue: boolean;
  maxPending: number;
}

export const AUTO_ENQUEUE_MAX_PIXELS = 1_000_000; // ~1 MP (plan §6)

export const ENHANCE_SETTINGS_DEFAULTS: EnhanceSettings = {
  windowMode: 'anytime',
  windowStart: 2 * 60, // 02:00
  windowEnd: 6 * 60, // 06:00
  chargingOnly: false,
  autoEnqueue: false,
  maxPending: 200,
};

export async function getEnhanceSettings(): Promise<EnhanceSettings> {
  const [mode, start, end, charging, auto, cap] = await Promise.all([
    getSetting('enhance.windowMode'),
    getSetting('enhance.windowStart'),
    getSetting('enhance.windowEnd'),
    getSetting('enhance.chargingOnly'),
    getSetting('enhance.autoEnqueue'),
    getSetting('enhance.maxPending'),
  ]);
  return {
    windowMode: mode === 'night' ? 'night' : 'anytime',
    windowStart: clampMinutes(Number(start) || ENHANCE_SETTINGS_DEFAULTS.windowStart),
    windowEnd: clampMinutes(Number(end) || ENHANCE_SETTINGS_DEFAULTS.windowEnd),
    chargingOnly: charging === '1',
    autoEnqueue: auto === '1',
    maxPending: Math.max(1, Math.min(200, Number(cap) || ENHANCE_SETTINGS_DEFAULTS.maxPending)),
  };
}

function clampMinutes(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return ((Math.trunc(v) % 1440) + 1440) % 1440;
}

export async function setEnhanceSetting(key: keyof EnhanceSettings, value: string | number | boolean): Promise<void> {
  await setSetting(`enhance.${key}`, String(value));
}

// ---------- storage helpers ----------

function rowToJob(r: UpscaleQueueRow): UpscaleJob {
  return {
    id: r.id,
    itemId: r.item_id,
    srcName: r.src_name,
    srcWidth: r.src_width,
    srcHeight: r.src_height,
    scale: r.scale,
    status: r.status,
    tilesDone: r.tiles_done,
    tilesTotal: r.tiles_total,
    error: r.error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function listJobs(): Promise<UpscaleJob[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<UpscaleQueueRow>(
    'SELECT * FROM upscale_queue ORDER BY created_at ASC'
  );
  return rows.map(rowToJob);
}

async function patchJob(id: string, patch: Partial<UpscaleQueueRow>): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE upscale_queue SET
       status = COALESCE(?, status),
       tiles_done = COALESCE(?, tiles_done),
       tiles_total = COALESCE(?, tiles_total),
       error = ?,
       cancel_requested = COALESCE(?, cancel_requested),
       updated_at = ?
     WHERE id = ?`,
    [
      patch.status ?? null,
      patch.tiles_done ?? null,
      patch.tiles_total ?? null,
      patch.error ?? null, // nullable-and-clearable on purpose
      patch.cancel_requested ?? null,
      Date.now(),
      id,
    ]
  );
}

// ---------- enqueue ----------

export interface EnqueueReport {
  queued: number;
  skippedTooLarge: number;
  skippedDone: number;
  skippedDuplicate: number;
  skippedFull: number;
}

/**
 * Enqueues eligible images for batch enhancement. Dedupes by (item_id,
 * scale) — an already queued/running job wins; a finished one blocks
 * re-enqueue while its output exists. Caps pending at the configured limit.
 */
export async function enqueueItems(items: VaultItem[], scale = 2): Promise<EnqueueReport> {
  const report: EnqueueReport = {
    queued: 0,
    skippedTooLarge: 0,
    skippedDone: 0,
    skippedDuplicate: 0,
    skippedFull: 0,
  };
  if (items.length === 0) return report;

  const db = await getDb();
  const settings = await getEnhanceSettings();

  const pending = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM upscale_queue WHERE status IN ('queued','running')`
  );
  let pendingCount = pending?.n ?? 0;

  const existing = await db.getAllAsync<{ item_id: string; scale: number; status: string }>(
    'SELECT item_id, scale, status FROM upscale_queue'
  );
  const activeKeys = new Set(
    existing.filter((r) => r.status === 'queued' || r.status === 'running').map((r) => key(r.item_id, r.scale))
  );
  const doneKeys = new Set(existing.filter((r) => r.status === 'done').map((r) => key(r.item_id, r.scale)));

  const now = Date.now();
  for (const item of items) {
    const verdict = eligibility(item as EligibleItem, (id) => doneKeys.has(key(id, scale)) || upscaledOutputExists(id, scale), scale);
    if (verdict === 'not-image') continue;
    if (verdict === 'too-large' || verdict === 'unknown-dims') {
      report.skippedTooLarge++;
      continue;
    }
    if (verdict === 'already-done') {
      report.skippedDone++;
      continue;
    }
    if (activeKeys.has(key(item.id, scale))) {
      report.skippedDuplicate++;
      continue;
    }
    if (pendingCount >= settings.maxPending) {
      report.skippedFull++;
      continue;
    }
    const id = randomId();
    await db.runAsync(
      `INSERT INTO upscale_queue (id, item_id, src_name, src_width, src_height, scale, status, tiles_done, tiles_total, error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, 0, NULL, ?, ?)`,
      [id, item.id, item.name, item.width ?? null, item.height ?? null, scale, now, now]
    );
    activeKeys.add(key(item.id, scale));
    pendingCount++;
    report.queued++;
  }

  if (report.queued > 0) {
    diag.info('upscale-queue', 'enqueued', { ...report });
    await useUpscaleQueueStore.getState().refresh();
    kickRunner();
  }
  return report;
}

const key = (itemId: string, scale: number) => `${itemId}:${scale}`;

// ---------- cancel / cleanup ----------

/** Jobs whose user requested cancellation; polled by the runner between tiles. */
const cancelRequested = new Set<string>();

export async function cancelJob(id: string): Promise<void> {
  const db = await getDb();
  const row = await db.getFirstAsync<UpscaleQueueRow>('SELECT * FROM upscale_queue WHERE id = ?', [id]);
  if (!row) return;
  if (row.status === 'queued') {
    await patchJob(id, { status: 'canceled', error: null, cancel_requested: 0 });
  } else if (row.status === 'running') {
    cancelRequested.add(id);
    // Prevent a force-stop mid-abort from requeueing the job on next launch.
    await patchJob(id, { cancel_requested: 1 });
  }
  await useUpscaleQueueStore.getState().refresh();
}

export async function cancelAllJobs(): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE upscale_queue SET status = 'canceled', error = NULL, cancel_requested = 0, updated_at = ? WHERE status = 'queued'`,
    [Date.now()]
  );
  const running = await db.getAllAsync<{ id: string }>(`SELECT id FROM upscale_queue WHERE status = 'running'`);
  for (const r of running) cancelRequested.add(r.id);
  if (running.length > 0) {
    await db.runAsync(
      `UPDATE upscale_queue SET cancel_requested = 1, updated_at = ? WHERE status = 'running'`,
      [Date.now()]
    );
  }
  await useUpscaleQueueStore.getState().refresh();
}

/** Re-queues user-canceled jobs (the queue screen's "restore" affordance). */
export async function requeueCanceled(): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE upscale_queue SET status = 'queued', error = NULL, cancel_requested = 0, updated_at = ? WHERE status IN ('canceled','failed')`,
    [Date.now()]
  );
  await useUpscaleQueueStore.getState().refresh();
  kickRunner();
}

export async function clearFinishedJobs(): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM upscale_queue WHERE status IN ('done','failed','canceled')`);
  await useUpscaleQueueStore.getState().refresh();
}

// ---------- runner ----------

let running = false;
let wake = false;

/** Kick the runner. Safe to call repeatedly — coalesced. */
export function kickRunner(): void {
  wake = true;
  void runRunner();
}

/**
 * Live heavy-phase signals (imports / embeddings). import-queue registers a
 * provider at module init (breaking the import cycle at one direction only);
 * with no provider (tests), nothing heavy is ever active.
 */
let heavyPhaseSignals: (() => { importActive: boolean; embeddingActive: boolean }) | null = null;

export function registerHeavyPhaseSignals(
  provider: () => { importActive: boolean; embeddingActive: boolean }
): void {
  heavyPhaseSignals = provider;
}

function heavyPhasesActive(): { importActive: boolean; embeddingActive: boolean } {
  return heavyPhaseSignals?.() ?? { importActive: false, embeddingActive: false };
}

function decisionInputs(settings: EnhanceSettings, appState: AppStateStatus): RunnerInputs {
  const heavy = heavyPhasesActive();
  const now = new Date();
  const minutesOfDay = now.getHours() * 60 + now.getMinutes();
  const windowEnabled = settings.windowMode === 'night';
  return {
    windowStart: windowEnabled ? settings.windowStart : 0,
    windowEnd: windowEnabled ? settings.windowEnd : 1440,
    minutesOfDay,
    chargingOnly: settings.chargingOnly,
    charging: true, // expo-battery deferred — gate is inert while false is configured
    // A running foreground service counts as "active" for the ladder: the
    // process is deliberately kept alive, so tiles may continue.
    appState: isKeepAliveRunning()
      ? 'active'
      : appState === 'active'
        ? 'active'
        : appState === 'inactive'
          ? 'inactive'
          : 'background',
    importActive: heavy.importActive,
    embeddingActive: heavy.embeddingActive,
    thermalStop: false, // thermal stop is handled by pacing, not the ladder
    memWarning: false, // wired with the memory-warning abort in the tile loop
    userCancel: false, // cancel flows through cancelRequested per job
    hasPendingWork: true, // the runner only evaluates this when work exists
  };
}

async function runRunner(): Promise<void> {
  if (running) return;
  running = true;
  // The foreground-service hold spans this whole runner session (all jobs),
  // not one job: releasing between jobs would drop the service, and Android
  // refuses to restart it from the background.
  let held = false;
  const ensureHeld = async () => {
    if (!held) {
      await acquireKeepAlive('upscale', { label: 'Enhancing images…' });
      held = true;
    }
  };
  try {
    const db = await getDb();
    while (wake) {
      wake = false;
      // Any 'running' row at runner start belongs to a dead process. A
      // persisted cancel intent wins over requeueing the job.
      await applyLaunchQueueRecovery(db, 'upscale_queue');
      await useUpscaleQueueStore.getState().refresh();

      for (;;) {
        const row = await db.getFirstAsync<UpscaleQueueRow>(
          `SELECT * FROM upscale_queue WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`
        );
        if (!row) break;

        const settings = await getEnhanceSettings();
        const decide = () =>
          runnerDecision({
            ...decisionInputs(settings, (AppState.currentState || 'active') as AppStateStatus),
            hasPendingWork: true,
          });
        let decision = decide();
        if (decision !== 'run' && !isKeepAliveRunning() && AppState.currentState !== 'active') {
          // Backgrounded with work pending: try to raise the foreground
          // service (Android may refuse from the background — then the
          // re-decision stays 'pause' and we resume on the next kick).
          await ensureHeld();
          decision = decide();
        }
        if (decision !== 'run') {
          diag.info('upscale-queue', `idle (${decision})`, {
            windowMode: settings.windowMode,
            appState: AppState.currentState,
          });
          break; // outside window / blocked — re-evaluated on foreground or kick
        }
        // Start (or keep) the service before the first tile so backgrounding
        // mid-job cannot strand the runner between jobs.
        await ensureHeld();

        try {
          await processJob(row);
        } catch (e) {
          console.warn('upscale job crashed', row.src_name, e);
          await patchJob(row.id, { status: 'failed', error: e instanceof Error ? e.message : String(e), cancel_requested: 0 });
          cancelRequested.delete(row.id);
        }
        await useUpscaleQueueStore.getState().refresh();
      }
    }
  } catch (e) {
    console.warn('upscale runner crashed', e);
  } finally {
    running = false;
    if (held) await releaseKeepAlive('upscale').catch(() => {});
    await useUpscaleQueueStore.getState().refresh().catch(() => {});
  }
}

function setLive(live: UpscaleQueueLive | null): void {
  useUpscaleQueueStore.setState({ live });
}

async function processJob(row: UpscaleQueueRow): Promise<void> {
  const db = await getDb();

  if (cancelRequested.has(row.id) || row.cancel_requested === 1) {
    cancelRequested.delete(row.id);
    await patchJob(row.id, { status: 'canceled', error: null, cancel_requested: 0 });
    return;
  }

  // Deleted item → drop the row (the snapshot is all we have; item lookup
  // tells the truth).
  const item = await db.getFirstAsync<{ id: string; name: string; file_path: string }>(
    'SELECT id, name, file_path FROM items WHERE id = ?',
    [row.item_id]
  );
  if (!item) {
    await db.runAsync('DELETE FROM upscale_queue WHERE id = ?', [row.id]);
    diag.info('upscale-queue', 'job dropped (item deleted)', { jobId: row.id, itemId: row.item_id });
    return;
  }

  // Output already exists (finished before a crash, or enhanced interactively) → skip.
  if (upscaledOutputExists(row.item_id, row.scale)) {
    await patchJob(row.id, { status: 'done', error: null, cancel_requested: 0, tiles_done: row.tiles_total, tiles_total: row.tiles_total });
    diag.info('upscale-queue', 'job skipped (output exists)', { jobId: row.id });
    return;
  }

  // Stale snapshot check: the source must still exist with the same size
  // (a re-imported/changed file invalidates the queued work).
  const vault = await import('./vault');
  const media = vault.mediaFileFor({ id: row.item_id, file_path: item.file_path } as VaultItem);
  if (!media.exists) {
    await patchJob(row.id, { status: 'failed', error: 'Source file missing', cancel_requested: 0 });
    return;
  }

  await patchJob(row.id, { status: 'running', error: null, cancel_requested: 0 });
  diag.info('upscale-queue', `job start: ${row.src_name}`, { jobId: row.id });
  setLive({ jobId: row.id, itemId: row.item_id, tilesDone: 0, tilesTotal: 0 });
  await useUpscaleQueueStore.getState().refresh();

  // Persist tile progress at most every N tiles (DB write budget).
  const PERSIST_EVERY = 20;
  let lastPersisted = 0;

  try {
    await upscaleImage(media.uri, {
      id: row.item_id,
      scale: row.scale,
      maxOutputPixels: upscaleOutputBudget(row.scale),
      pacing: async () => {
        const t = await readThermal();
        const delay = pacingDelayMs(t.headroom ?? 1, t.batteryTempC);
        if (delay === null) {
          diag.warn('upscale-queue', 'thermal stop — parked', {
            headroom: t.headroom,
            batteryTempC: t.batteryTempC,
          });
          return delay;
        }
        if (await isMemoryPressured()) {
          // Park like a thermal stop: upscale.ts rechecks pacing every 30s,
          // so tiles resume on their own once headroom returns instead of
          // piling allocations into an LMK kill.
          diag.warn('upscale-queue', 'memory pressure — parked');
          return null;
        }
        return delay;
      },
      onProgress: (p) => {
        setLive({ jobId: row.id, itemId: row.item_id, tilesDone: p.tile, tilesTotal: p.tiles });
        updateKeepAlive('upscale', {
          label: `Enhancing ${row.src_name}`,
          progress: p.tiles > 0 ? p.tile / p.tiles : null,
        });
        if (p.tile - lastPersisted >= PERSIST_EVERY) {
          lastPersisted = p.tile;
          void patchJob(row.id, { tiles_done: p.tile, tiles_total: p.tiles }).catch(() => {});
        }
      },
      shouldAbort: () => cancelRequested.has(row.id),
    });
    if (cancelRequested.has(row.id)) {
      cancelRequested.delete(row.id);
      await patchJob(row.id, { status: 'canceled', error: null, cancel_requested: 0 });
      diag.info('upscale-queue', `job canceled: ${row.src_name}`, { jobId: row.id });
    } else {
      await patchJob(row.id, { status: 'done', error: null, cancel_requested: 0 });
      diag.info('upscale-queue', `job done: ${row.src_name}`, { jobId: row.id });
    }
  } catch (e) {
    if (e instanceof UpscaleAbortedError || cancelRequested.has(row.id)) {
      cancelRequested.delete(row.id);
      await patchJob(row.id, { status: 'canceled', error: null, cancel_requested: 0 });
      diag.info('upscale-queue', `job canceled (abort): ${row.src_name}`, { jobId: row.id });
    } else if (e instanceof UpscaleTooLargeError) {
      await patchJob(row.id, { status: 'failed', error: e.message, cancel_requested: 0 });
      diag.warn('upscale-queue', `job refused: ${row.src_name}`, { jobId: row.id, kind: e.kind });
    } else {
      const msg = e instanceof Error ? e.message : String(e);
      diag.error('upscale-queue', `job failed: ${row.src_name}`, { jobId: row.id, error: msg });
      await patchJob(row.id, { status: 'failed', error: msg, cancel_requested: 0 });
    }
  } finally {
    cancelRequested.delete(row.id);
    setLive(null);
    await useUpscaleQueueStore.getState().refresh();
    useVaultStore.getState().bump();
  }
}

// ---------- auto-enqueue on import ----------

/**
 * Auto-enqueue pass (default OFF): after the embedding sweep, queue every
 * small image (≤ ~1 MP) not yet enhanced. Called from the embedding sweep
 * completion path; silently does nothing when disabled.
 */
export async function autoEnqueueAfterEmbeddings(embeddedItemIds: string[]): Promise<void> {
  const settings = await getEnhanceSettings();
  if (!settings.autoEnqueue) return;
  const db = await getDb();
  if (embeddedItemIds.length === 0) return;
  const placeholders = embeddedItemIds.map(() => '?').join(', ');
  const small = await db.getAllAsync<VaultItem>(
    `SELECT id, type, name, width, height FROM items
     WHERE id IN (${placeholders}) AND type = 'image'
       AND width IS NOT NULL AND height IS NOT NULL
       AND width * height <= ${AUTO_ENQUEUE_MAX_PIXELS}`,
    embeddedItemIds
  );
  if (small.length === 0) return;
  const report = await enqueueItems(small);
  if (report.queued > 0) {
    diag.info('upscale-queue', 'auto-enqueued after embeddings', { ...report });
  }
}

/** Test hook: run the pump synchronously until the queue drains. */
export function kickRunnerForTest(): Promise<void> {
  wake = true;
  return runRunner();
}

// ---------- launch resume ----------

let resumed = false;

/**
 * Called once at app launch (beside the import queue's resumeQueue()):
 * re-queues crash orphans, seeds the store, restarts the runner when the
 * window allows. Also clears output artifacts for canceled/failed jobs
 * (regenerable cache).
 */
export async function resumeUpscaleQueue(): Promise<void> {
  if (resumed) return;
  resumed = true;
  try {
    const db = await getDb();
    // A cancel requested before the kill wins; plain crash orphans requeue.
    await applyLaunchQueueRecovery(db, 'upscale_queue');
    await cleanupOrphans();
    await useUpscaleQueueStore.getState().refresh();
    if (useUpscaleQueueStore.getState().active) kickRunner();
  } catch (e) {
    console.warn('upscale queue resume failed', e);
  }

  // Re-evaluate the window/ladder on every foreground return (also covers a
  // runner that paused because the background service could not start).
  // (The runner idles when the window/other phases block; this wakes it.)
  AppState.addEventListener('change', (state) => {
    if (state === 'active' && useUpscaleQueueStore.getState().active) kickRunner();
  });
}

/**
 * Enhanced versions are PRESERVED (since 1.2.3): an output file is an orphan
 * only when its vault item no longer exists. Files for live items are kept
 * so the viewer can keep toggling/sharing/exporting them.
 */
async function cleanupOrphans(): Promise<void> {
  try {
    if (!UPSCALED_DIR.exists) return;
    const db = await getDb();
    const keep = await db.getAllAsync<{ id: string }>(`SELECT id FROM items`);
    const keepIds = new Set(keep.flatMap((r) => [`${r.id}.x2.jpg`, `${r.id}.x4.jpg`]));
    for (const child of UPSCALED_DIR.list()) {
      if (!(child instanceof File)) continue;
      if (!keepIds.has(child.name)) {
        try {
          if (child.exists) child.delete();
        } catch {}
      }
    }
  } catch {}
}
