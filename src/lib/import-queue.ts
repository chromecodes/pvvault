import { create } from 'zustand';
import { Directory, File, Paths } from 'expo-file-system';
import { randomId } from './crypto';
import { getDb } from './db';
import { backfillEmbeddings, embeddingCoverage } from './embeddings';
import { ImportAbortedError, importZip, isZipFile, vaultQueueSrcDir } from './vault';
import { autoEnqueueAfterEmbeddings, registerHeavyPhaseSignals } from './upscale-queue';
import { useVaultStore } from './store';
import { diag } from './diag-log';
import {
  acquireKeepAlive,
  backgroundDelay,
  releaseKeepAlive,
  updateKeepAlive,
} from './background-keepalive';
import { waitForMemoryHeadroom } from './memory-limiter';
import { applyLaunchQueueRecovery } from './queue-launch';
import type { ImportProgress } from './types';

/**
 * Background import queue.
 *
 * Multiple .zip archives are imported strictly one-at-a-time inside the app
 * process while the user keeps using it. Design goals (device safety first,
 * time is irrelevant):
 *
 *  - Bounded memory: each archive is streamed to disk via `importZip` (never
 *    loaded whole into RAM), one file imported at a time.
 *  - Gentle pacing: `setImmediate`-style yields between files and between
 *    1 MiB extraction chunks keep the JS thread responsive.
 *  - Deferred embeddings: the TFLite pass runs via `backfillEmbeddings` AFTER
 *    each archive finishes (the heaviest CPU step never overlaps extraction).
 *  - Persistence: queue + per-entry progress live in the encrypted DB. If the
 *    app is killed mid-import, the job is re-queued on next launch and its
 *    already-imported entries are skipped.
 *  - Durable source: picked SAF URIs are copied into cache at enqueue time so
 *    a resume can still read the archive after the original picker grant dies.
 *  - Cooperative cancel: cancel requests are polled at chunk/file boundaries
 *    via ImportAbortedError — never mid-write.
 */

export type QueueJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled';

export interface QueueJob {
  id: string;
  name: string;
  sizeBytes: number | null;
  folderId: string | null;
  status: QueueJobStatus;
  imported: number;
  skipped: number;
  failed: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Live progress of the running job (mirrors ImportProgress + embed phase). */
export interface QueueLive {
  jobId: string;
  jobName: string;
  done: number;
  /** 0 while the total is unknown (still extracting) */
  total: number;
  currentFile: string | null;
  phase: 'extract' | 'encrypt' | 'embed';
}

interface QueueRow {
  id: string;
  name: string;
  src_name: string;
  size_bytes: number | null;
  folder_id: string | null;
  status: QueueJobStatus;
  imported: number;
  skipped: number;
  failed: number;
  error: string | null;
  /** Persisted user cancel intent (kills between request and status update). */
  cancel_requested: number;
  created_at: number;
  updated_at: number;
}

interface ImportQueueState {
  jobs: QueueJob[];
  /** true while any job is queued or running (drives the banner) */
  active: boolean;
  live: QueueLive | null;
  refresh: () => Promise<void>;
}

export const useImportQueueStore = create<ImportQueueState>((set) => ({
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

// ---------- storage helpers ----------

/**
 * Durable copies of the picked archives. This used to live in `Paths.cache`,
 * which Android may clear at any time (the queued job then lost its source).
 */
const QUEUE_SRC_DIR = vaultQueueSrcDir;
/** Pre-1.2.5 location; migrated once at launch. */
const LEGACY_QUEUE_SRC_DIR = new Directory(Paths.cache, 'zip-queue-src');

function ensureQueueSrcDir(): void {
  if (!QUEUE_SRC_DIR.exists) {
    QUEUE_SRC_DIR.create({ intermediates: true, idempotent: true });
  }
}

/**
 * One-time move of queue archives out of the OS cache dir. Copies first, then
 * deletes the legacy file; a destination that already exists wins.
 */
async function migrateQueueSources(): Promise<void> {
  ensureQueueSrcDir();
  if (!LEGACY_QUEUE_SRC_DIR.exists) return;
  try {
    for (const child of LEGACY_QUEUE_SRC_DIR.list()) {
      if (!(child instanceof File)) continue;
      const dest = new File(QUEUE_SRC_DIR, child.name);
      try {
        // copy() is async: awaiting is what guarantees the archive is in the
        // durable dir before the pump starts (and before the legacy copy goes).
        if (!dest.exists) await child.copy(dest);
        if (dest.exists) child.delete();
      } catch (e) {
        console.warn('queue archive migration skipped', child.name, e);
      }
    }
    if (LEGACY_QUEUE_SRC_DIR.list().length === 0) LEGACY_QUEUE_SRC_DIR.delete();
  } catch (e) {
    console.warn('queue archive migration failed', e);
  }
}

function rowToJob(r: QueueRow): QueueJob {
  return {
    id: r.id,
    name: r.name,
    sizeBytes: r.size_bytes,
    folderId: r.folder_id,
    status: r.status,
    imported: r.imported,
    skipped: r.skipped,
    failed: r.failed,
    error: r.error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function listJobs(): Promise<QueueJob[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<QueueRow>(
    'SELECT * FROM import_queue ORDER BY created_at ASC'
  );
  return rows.map(rowToJob);
}

async function getJob(id: string): Promise<QueueRow | null> {
  const db = await getDb();
  return db.getFirstAsync<QueueRow>('SELECT * FROM import_queue WHERE id = ?', [id]);
}

async function patchJob(id: string, patch: Partial<QueueRow>): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE import_queue SET
       name = COALESCE(?, name),
       status = COALESCE(?, status),
       imported = COALESCE(?, imported),
       skipped = COALESCE(?, skipped),
       failed = COALESCE(?, failed),
       error = ?,
       cancel_requested = COALESCE(?, cancel_requested),
       updated_at = ?
     WHERE id = ?`,
    [
      patch.name ?? null,
      patch.status ?? null,
      patch.imported ?? null,
      patch.skipped ?? null,
      patch.failed ?? null,
      patch.error ?? null, // error is nullable-and-clearable on purpose
      patch.cancel_requested ?? null,
      Date.now(),
      id,
    ]
  );
}

/** Removes the cached source archive for a job (best-effort). */
function deleteCachedZip(srcName: string | null | undefined): void {
  if (!srcName) return;
  try {
    const f = new File(QUEUE_SRC_DIR, srcName);
    if (f.exists) f.delete();
  } catch {}
}

/** Removes a job's extraction staging dir (best-effort). */
function deleteStagingDir(jobId: string): void {
  try {
    const dir = new Directory(Paths.cache, `zip-import-${jobId}`);
    if (dir.exists) dir.delete();
  } catch {}
}

function sleep(ms: number): Promise<void> {
  // Native-pool delay: JS timers stall while the activity is paused, which
  // would wedge the pump between archives when backgrounded.
  return backgroundDelay(ms);
}

// ---------- enqueue ----------

/**
 * Copies picked archives into the queue's cache and enqueues them.
 * Returns how many were actually queued (non-zip files are ignored).
 */
export async function enqueueZipFiles(files: File[], folderId: string | null): Promise<number> {
  if (files.length === 0) return 0;
  ensureQueueSrcDir();

  const db = await getDb();
  const now = Date.now();
  let enqueued = 0;
  for (const picked of files) {
    try {
      if (!(await isZipFile(picked))) continue;
      const id = randomId();
      const srcName = `${id}.zip`;
      const dest = new File(QUEUE_SRC_DIR, srcName);
      if (dest.exists) dest.delete();
      // Durable copy: SAF content URIs lose read permission after restart.
      // Await the copy so the row is never inserted before the bytes land.
      await new File(picked.uri).copy(dest);
      await db.runAsync(
        `INSERT INTO import_queue (id, name, src_name, size_bytes, folder_id, status, imported, skipped, failed, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'queued', 0, 0, 0, NULL, ?, ?)`,
        [id, picked.name, srcName, dest.size ?? null, folderId, now, now]
      );
      enqueued++;
    } catch (e) {
      console.warn('zip enqueue failed', picked.name, e);
    }
  }
  if (enqueued > 0) {
    await useImportQueueStore.getState().refresh();
    kickPump();
  }
  return enqueued;
}

// ---------- cancel / cleanup ----------

/** Jobs whose user requested cancellation; polled by the pump between chunks/files. */
const cancelRequested = new Set<string>();

/** Cancels a queued job (removes it) or asks the running job to stop at the next boundary. */
export async function cancelJob(id: string): Promise<void> {
  const job = await getJob(id);
  if (!job) return;
  if (job.status === 'queued') {
    await patchJob(id, { status: 'canceled', error: null, cancel_requested: 0 });
    deleteCachedZip(job.src_name);
  } else if (job.status === 'running') {
    cancelRequested.add(id);
    // Persist the intent: a kill before the next abort boundary must not leave
    // a plain 'running' row that relaunch would silently resume.
    await patchJob(id, { cancel_requested: 1 });
  }
  await useImportQueueStore.getState().refresh();
}

/** Deletes finished (done/failed/canceled) jobs and their cached archives. */
export async function clearFinishedJobs(): Promise<void> {
  const db = await getDb();
  const finished = await db.getAllAsync<{ id: string; src_name: string }>(
    `SELECT id, src_name FROM import_queue WHERE status IN ('done','failed','canceled')`
  );
  for (const row of finished) {
    deleteCachedZip(row.src_name);
    deleteStagingDir(row.id);
  }
  await db.runAsync(`DELETE FROM import_queue WHERE status IN ('done','failed','canceled')`);
  await db.runAsync(
    'DELETE FROM import_queue_entries WHERE job_id NOT IN (SELECT id FROM import_queue)'
  );
  await useImportQueueStore.getState().refresh();
}

// ---------- pump ----------

let pumping = false;
let pumpWake = false;

/** Kick the pump. Safe to call repeatedly — coalesced via pumpWake. */
export function kickPump(): void {
  pumpWake = true;
  void runPump();
}

async function runPump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    // Keep the process alive in the background for the whole pump session
    // (extraction + the deferred embedding sweep below). Released in
    // `finally` when the queue has drained.
    await acquireKeepAlive('import', { label: 'Importing archives…' });
    const db = await getDb();
    while (pumpWake) {
      pumpWake = false;
      // Any 'running' row at pump start belongs to a dead process. A persisted
      // cancel intent wins: it is marked canceled instead of restarted.
      await applyLaunchQueueRecovery(db, 'import_queue');
      await useImportQueueStore.getState().refresh();

      for (;;) {
        const row = await db.getFirstAsync<QueueRow>(
          `SELECT * FROM import_queue WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`
        );
        if (!row) break;
        try {
          await processJob(row);
        } catch (e) {
          // processJob handles its own errors; this is a last-resort guard so
          // one broken job can never kill the pump loop.
          console.warn('queue job crashed', row.name, e);
          await patchJob(row.id, { status: 'failed', error: e instanceof Error ? e.message : String(e), cancel_requested: 0 });
          cancelRequested.delete(row.id);
        }
        await useImportQueueStore.getState().refresh();
      }

      // Hold indexing until EVERY queued archive is imported: one TFLite pass
      // for the whole batch (per-archive indexing would thrash the CPU between
      // downloads/extractions). If new jobs arrived during the pass, the outer
      // loop imports them first and indexes again at the end.
      if (pumpWake) continue;
      await runEmbeddingSweep();
    }
  } catch (e) {
    console.warn('import queue pump crashed', e);
  } finally {
    pumping = false;
    await releaseKeepAlive('import').catch(() => {});
    await useImportQueueStore.getState().refresh().catch(() => {});
  }
}

function setLive(live: QueueLive | null): void {
  useImportQueueStore.setState({ live });
}

async function processJob(row: QueueRow): Promise<void> {
  const db = await getDb();

  // If the user already canceled this job while it was waiting, drop it now.
  if (cancelRequested.has(row.id) || row.cancel_requested === 1) {
    cancelRequested.delete(row.id);
    await patchJob(row.id, { status: 'canceled', error: null, cancel_requested: 0 });
    deleteCachedZip(row.src_name);
    return;
  }

  await patchJob(row.id, {
    status: 'running',
    imported: 0,
    skipped: 0,
    failed: 0,
    error: null,
    cancel_requested: 0,
  });
  diag.info('queue', `job start: ${row.name}`, { jobId: row.id, sizeBytes: row.size_bytes });
  setLive({ jobId: row.id, jobName: row.name, done: 0, total: 0, currentFile: null, phase: 'extract' });
  await useImportQueueStore.getState().refresh();

  const zipFile = new File(QUEUE_SRC_DIR, row.src_name);
  if (!zipFile.exists) {
    await patchJob(row.id, {
      status: 'failed',
      error: 'Archive missing from app storage — add the zip again',
      cancel_requested: 0,
    });
    deleteStagingDir(row.id);
    return;
  }

  // Resume support: entries recorded by a previous run are re-extracted but
  // not re-imported (extraction is deterministic; skipping happens at import).
  const skipRows = await db.getAllAsync<{ path: string }>(
    'SELECT path FROM import_queue_entries WHERE job_id = ?',
    [row.id]
  );
  const skipPaths = new Set(skipRows.map((r) => r.path));

  let lastBump = 0;
  const bumpThrottled = (force = false) => {
    const t = Date.now();
    if (force || t - lastBump > 600) {
      lastBump = t;
      useVaultStore.getState().bump();
    }
  };

  try {
    const summary = await importZip(
      zipFile.uri,
      row.folder_id,
      (p: ImportProgress) => {
        setLive({
          jobId: row.id,
          jobName: row.name,
          done: p.done,
          total: p.total,
          currentFile: p.current || null,
          phase: p.phase ?? 'extract',
        });
        updateKeepAlive('import', {
          label: p.current ? `Importing ${p.current}` : 'Importing archives…',
          progress: p.total > 0 ? p.done / p.total : null,
        });
      },
      {
        stagingName: `zip-import-${row.id}`,
        skipPaths,
        deferEmbedding: true,
        shouldAbort: () => cancelRequested.has(row.id),
        memoryGate: async () => {
          await waitForMemoryHeadroom('import');
        },
        onEntryImported: (entryPath) => {
          void db
            .runAsync('INSERT OR REPLACE INTO import_queue_entries (job_id, path) VALUES (?, ?)', [
              row.id,
              entryPath,
            ])
            .catch(() => {});
          bumpThrottled();
        },
      }
    );

    if (cancelRequested.has(row.id)) {
      cancelRequested.delete(row.id);
      await patchJob(row.id, { status: 'canceled', error: null, cancel_requested: 0 });
      diag.info('queue', `job canceled: ${row.name}`, { jobId: row.id });
    } else {
      await patchJob(row.id, {
        status: 'done',
        imported: summary.imported,
        skipped: summary.skipped,
        failed: summary.failed,
        error: null,
        cancel_requested: 0,
      });
      diag.info('queue', `job done: ${row.name}`, {
        jobId: row.id,
        imported: summary.imported,
        skipped: summary.skipped,
        failed: summary.failed,
      });
    }
  } catch (e) {
    if (e instanceof ImportAbortedError || cancelRequested.has(row.id)) {
      cancelRequested.delete(row.id);
      await patchJob(row.id, { status: 'canceled', error: null, cancel_requested: 0 });
      diag.info('queue', `job canceled (abort): ${row.name}`, { jobId: row.id });
    } else {
      console.warn('zip import failed', row.name, e);
      diag.error('queue', `job failed: ${row.name}`, {
        jobId: row.id,
        error: e instanceof Error ? e.message : String(e),
      });
      await patchJob(row.id, { status: 'failed', error: e instanceof Error ? e.message : String(e), cancel_requested: 0 });
    }
  } finally {
    deleteStagingDir(row.id);
    // Keep the cached zip for done/failed/canceled? No — it's not needed anymore.
    deleteCachedZip(row.src_name);
    cancelRequested.delete(row.id);
    bumpThrottled(true);
  }

  setLive(null);
  await useImportQueueStore.getState().refresh();
  bumpThrottled(true);

  // Breathing room between archives.
  await sleep(300);
}

/**
 * Deferred second pass: embeddings for everything still missing one — the
 * images of all imported archives plus anything a previous crash left
 * un-embedded. Runs once after the queue fully drains (and at launch), with a
 * small retry loop because a concurrently-running backfill makes
 * backfillEmbeddings a no-op. The banner shows live progress during the
 * sweep; with thousands of images this takes many minutes — the sweep holds
 * the background foreground service (via backfillEmbeddings), so it keeps
 * indexing after the app is backgrounded, and the notification shows the
 * same progress.
 */
let sweepRunning = false;
/** True while the all-archives embedding sweep is running (runner gate). */
export function isEmbeddingSweepRunning(): boolean {
  return sweepRunning;
}
export async function runEmbeddingSweep(): Promise<void> {
  if (sweepRunning) return;
  sweepRunning = true;
  diag.info('queue', 'indexing sweep start');
  setLive({ jobId: '', jobName: 'All archives', done: 0, total: 0, currentFile: null, phase: 'embed' });
  let embeddedIds: string[] = [];
  let embeddedBefore = 0;
  try {
    const db = await getDb();
    const missing = await db.getAllAsync<{ id: string }>(
      `SELECT id FROM items WHERE type = 'image' AND embedding IS NULL`
    );
    embeddedIds = missing.map((r) => r.id);
    embeddedBefore = (await embeddingCoverage()).embedded;
    for (let attempt = 0; attempt < 3; attempt++) {
      await backfillEmbeddings((p) => {
        setLive({ jobId: '', jobName: 'All archives', done: p.done, total: p.total, currentFile: null, phase: 'embed' });
        updateKeepAlive('embeddings', {
          label: 'Indexing images…',
          progress: p.total > 0 ? p.done / p.total : null,
        });
      });
      const coverage = await embeddingCoverage();
      if (coverage.embedded >= coverage.total) break;
      await sleep(2000);
    }
    diag.info('queue', 'indexing sweep end');
  } catch (e) {
    diag.error('queue', `indexing sweep failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    sweepRunning = false;
  }
  setLive(null);
  // Only a sweep that actually embedded something changes the story universe;
  // a launch sweep over an already-indexed vault must not invalidate caches.
  let embeddedAfter = embeddedBefore;
  try {
    embeddedAfter = (await embeddingCoverage()).embedded;
  } catch {}
  if (embeddedAfter > embeddedBefore) useVaultStore.getState().bump();
  // v1.2: auto-enqueue small images after their embedding pass (default OFF;
  // never overlaps the enhance runner — the ladder gates on this sweep).
  void autoEnqueueAfterEmbeddings(embeddedIds).catch(() => {});
}

// ---------- launch resume ----------

// Heavy-phase gate for the upscale runner (v1.2): imports/embeddings active
// → batch enhancement pauses at its next tile boundary. Registered after the
// module body (the provider dereferences the store lazily, on each call).
registerHeavyPhaseSignals(() => ({
  importActive: useImportQueueStore.getState().active,
  embeddingActive: isEmbeddingSweepRunning(),
}));

let resumed = false;

/**
 * Called once at app launch (after the DB is open): cleans crash orphans,
 * seeds the store, and restarts the pump if anything is pending.
 */
export async function resumeQueue(): Promise<void> {
  if (resumed) return;
  resumed = true;
  try {
    // Archives used to live under Paths.cache; move them before any job runs.
    await migrateQueueSources();
    const db = await getDb();
    // Persisted cancel intent beats crash-resume; plain crash orphans requeue.
    await applyLaunchQueueRecovery(db, 'import_queue');
    await cleanupOrphans();
    await useImportQueueStore.getState().refresh();
    if (useImportQueueStore.getState().active) kickPump();
  } catch (e) {
    console.warn('queue resume failed', e);
  }
}

/**
 * After a crash/kill: staging dirs and cached archives that don't belong to a
 * live (queued/running) job are garbage.
 */
async function cleanupOrphans(): Promise<void> {
  const db = await getDb();
  const liveRows = await db.getAllAsync<{ id: string; src_name: string; status: string }>(
    `SELECT id, src_name, status FROM import_queue WHERE status IN ('queued','running')`
  );
  const liveIds = new Set(liveRows.map((r) => r.id));
  const liveSrc = new Set(liveRows.map((r) => r.src_name));

  // Staging dirs from interrupted runs (pump wipes its own before/after, this
  // catches dirs whose job row vanished or process died mid-extract).
  try {
    const cacheDir = new Directory(Paths.cache);
    if (cacheDir.exists) {
      for (const child of cacheDir.list()) {
        const name = child.name;
        if (!name.startsWith('zip-import-')) continue;
        const jobId = name.slice('zip-import-'.length);
        if (!liveIds.has(jobId)) {
          try {
            if (child.exists) child.delete();
          } catch {}
        }
      }
    }
  } catch {}

  // Cached archives for jobs that no longer exist or are finished.
  try {
    if (QUEUE_SRC_DIR.exists) {
      for (const child of QUEUE_SRC_DIR.list()) {
        if (child instanceof File && !liveSrc.has(child.name)) {
          try {
            child.delete();
          } catch {}
        }
      }
    }
  } catch {}

  // Entries rows for dead jobs (e.g. wiped via wipeVault).
  await db.runAsync(
    'DELETE FROM import_queue_entries WHERE job_id NOT IN (SELECT id FROM import_queue)'
  );
}
