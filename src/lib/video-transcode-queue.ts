import { getDb } from './db';
import { randomId } from './crypto';
import { IDENTITY_ADJUSTMENT, type VideoAdjustment } from './media-core';
import type { VaultItem } from './types';
import { applyLaunchQueueRecovery } from './queue-launch';
import { derivedFileFor, executeVideoTranscode, hasDerivedCopy } from './video-transcode';
import {
  normalizeTrimRange,
  parseVideoAdjustment,
  serializeVideoAdjustment,
  type VideoTranscodeOptions,
} from './video-transcode-core';

export type VideoTranscodeJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled';

export interface VideoTranscodeJob {
  id: string;
  itemId: string;
  adjustment: VideoAdjustment;
  startMs: number;
  endMs: number | null;
  status: VideoTranscodeJobStatus;
  progress: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

interface VideoTranscodeQueueRow {
  id: string;
  item_id: string;
  adjustment_json: string;
  start_ms: number;
  end_ms: number | null;
  status: VideoTranscodeJobStatus;
  progress: number;
  error: string | null;
  cancel_requested: number;
  created_at: number;
  updated_at: number;
}

type JobListener = (jobs: VideoTranscodeJob[]) => void;
interface JobWaiter {
  item: VaultItem;
  onProgress?: (progress: number) => void;
  resolve: (uri: string) => void;
  reject: (error: Error) => void;
}

const listeners = new Set<JobListener>();
const waiters = new Map<string, Set<JobWaiter>>();
let wake = false;
let runnerPromise: Promise<void> | null = null;
let resumed = false;

function rowToJob(row: VideoTranscodeQueueRow): VideoTranscodeJob {
  let adjustment = IDENTITY_ADJUSTMENT;
  let status = row.status;
  let error = row.error;
  try {
    adjustment = parseVideoAdjustment(row.adjustment_json);
  } catch (e) {
    status = 'failed';
    error = e instanceof Error ? e.message : String(e);
  }
  return {
    id: row.id,
    itemId: row.item_id,
    adjustment,
    startMs: row.start_ms,
    endMs: row.end_ms,
    status,
    progress: row.progress,
    error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listJobs(): Promise<VideoTranscodeJob[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<VideoTranscodeQueueRow>(
    'SELECT * FROM video_transcode_queue ORDER BY created_at ASC',
  );
  return rows.map(rowToJob);
}

/** Latest job for one item, used to rehydrate player export state. */
export async function getVideoTranscodeJob(itemId: string): Promise<VideoTranscodeJob | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<VideoTranscodeQueueRow>(
    'SELECT * FROM video_transcode_queue WHERE item_id = ? ORDER BY created_at DESC LIMIT 1',
    [itemId],
  );
  return row ? rowToJob(row) : null;
}

export function subscribeVideoTranscodeJobs(listener: JobListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function patchJob(id: string, patch: {
  status?: VideoTranscodeJobStatus;
  progress?: number;
  error?: string | null;
  cancelRequested?: number;
}): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE video_transcode_queue SET
       status = COALESCE(?, status),
       progress = COALESCE(?, progress),
       error = ?,
       cancel_requested = COALESCE(?, cancel_requested),
       updated_at = ?
     WHERE id = ?`,
    [patch.status ?? null, patch.progress ?? null, patch.error ?? null, patch.cancelRequested ?? null, Date.now(), id],
  );
}

function notifyWaiter(id: string, waiter: JobWaiter, job: VideoTranscodeJob): boolean {
  if (job.status === 'queued' || job.status === 'running') {
    waiter.onProgress?.(job.progress);
    return false;
  }
  if (job.status === 'done') waiter.resolve(derivedFileFor(waiter.item).uri);
  else waiter.reject(new Error(job.error ?? (job.status === 'canceled' ? 'Export canceled' : 'Export failed')));
  waiters.get(id)?.delete(waiter);
  return true;
}

async function emitJobs(): Promise<void> {
  const jobs = await listJobs();
  for (const listener of listeners) {
    try { listener(jobs); } catch { /* one UI subscriber cannot break the worker */ }
  }
  for (const job of jobs) {
    const registered = waiters.get(job.id);
    if (!registered) continue;
    for (const waiter of [...registered]) notifyWaiter(job.id, waiter, job);
    if (registered.size === 0) waiters.delete(job.id);
  }
}

/** Enqueue (or dedupe to the active job for this item) and start the FIFO worker. */
export async function enqueueVideoTranscode(
  item: VaultItem,
  adjustment: VideoAdjustment,
  options: VideoTranscodeOptions = {},
): Promise<VideoTranscodeJob> {
  const trim = normalizeTrimRange(options.startMs, options.endMs, item.duration_ms);
  const db = await getDb();
  const existing = await db.getFirstAsync<VideoTranscodeQueueRow>(
    `SELECT * FROM video_transcode_queue
      WHERE item_id = ? AND status IN ('queued','running')
      ORDER BY created_at DESC LIMIT 1`,
    [item.id],
  );
  if (existing) {
    kickQueue();
    return rowToJob(existing);
  }

  const now = Date.now();
  const id = `video-transcode-${randomId()}`;
  await db.runAsync(
    `INSERT INTO video_transcode_queue
      (id, item_id, adjustment_json, start_ms, end_ms, status, progress, error, cancel_requested, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'queued', 0, NULL, 0, ?, ?)`,
    [id, item.id, serializeVideoAdjustment(adjustment), trim.startMs, trim.endMs, now, now],
  );
  await emitJobs();
  kickQueue();
  const job = await getVideoTranscodeJob(item.id);
  if (!job) throw new Error('Export job could not be persisted');
  return job;
}

/** Public player API: enqueue durably and resolve with the derived URI on done. */
export async function transcodeVideoCopy(
  item: VaultItem,
  adjustment: VideoAdjustment,
  options: VideoTranscodeOptions = {},
): Promise<string> {
  const job = await enqueueVideoTranscode(item, adjustment, options);
  return new Promise<string>((resolve, reject) => {
    const registered = waiters.get(job.id) ?? new Set<JobWaiter>();
    registered.add({ item, onProgress: options.onProgress, resolve, reject });
    waiters.set(job.id, registered);
    kickQueue();
    // The worker may have finished between enqueue and waiter registration.
    void emitJobs().catch(reject);
  });
}

function kickQueue(): void {
  wake = true;
  void runQueue();
}

function runQueue(): Promise<void> {
  if (runnerPromise) return runnerPromise;
  runnerPromise = (async () => {
    try {
      const db = await getDb();
      while (wake) {
        wake = false;
        await applyLaunchQueueRecovery(db, 'video_transcode_queue');
        for (;;) {
          const row = await db.getFirstAsync<VideoTranscodeQueueRow>(
            `SELECT * FROM video_transcode_queue
              WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`,
          );
          if (!row) break;
          await processJob(row);
        }
      }
    } catch (e) {
      console.warn('video transcode queue failed', e);
    } finally {
      runnerPromise = null;
      await emitJobs().catch(() => {});
    }
  })();
  return runnerPromise;
}

async function processJob(row: VideoTranscodeQueueRow): Promise<void> {
  const db = await getDb();
  try {
    const item = await db.getFirstAsync<VaultItem>('SELECT * FROM items WHERE id = ?', [row.item_id]);
    if (!item) throw new Error('Source item no longer exists');

    // A recovered job that reached the filesystem before process death must
    // not encode again. New jobs start at zero and intentionally replace output.
    if (row.progress > 0 && hasDerivedCopy(item)) {
      await patchJob(row.id, { status: 'done', progress: 1, error: null, cancelRequested: 0 });
      await emitJobs();
      return;
    }

    const adjustment = parseVideoAdjustment(row.adjustment_json);
    const trim = normalizeTrimRange(row.start_ms, row.end_ms, item.duration_ms);
    await patchJob(row.id, { status: 'running', progress: row.progress, error: null, cancelRequested: 0 });
    await emitJobs();

    let lastPersisted = row.progress;
    let progressChain: Promise<void> = Promise.resolve();
    await executeVideoTranscode(item, adjustment, {
      ...trim,
      key: row.id,
      onProgress: (progress) => {
        if (progress - lastPersisted < 0.02 && progress < 1) return;
        lastPersisted = progress;
        progressChain = progressChain.then(async () => {
          await patchJob(row.id, { progress, error: null });
          await emitJobs();
        }).catch(() => {});
      },
    });
    await progressChain;
    await patchJob(row.id, { status: 'done', progress: 1, error: null, cancelRequested: 0 });
    await emitJobs();
  } catch (e) {
    await patchJob(row.id, {
      status: 'failed',
      error: e instanceof Error ? e.message : String(e),
      cancelRequested: 0,
    });
    await emitJobs();
  }
}

/** Deterministic test hook; also waits for an already-running pump. */
export function kickVideoTranscodeQueueForTest(): Promise<void> {
  wake = true;
  return runQueue();
}

/** Requeue crash orphans and resume durable exports once at app launch. */
export async function resumeVideoTranscodeQueue(): Promise<void> {
  if (resumed) return;
  resumed = true;
  try {
    const db = await getDb();
    await applyLaunchQueueRecovery(db, 'video_transcode_queue');
    await emitJobs();
    const active = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM video_transcode_queue WHERE status IN ('queued','running')`,
    );
    if ((active?.n ?? 0) > 0) kickQueue();
  } catch (e) {
    console.warn('video transcode queue resume failed', e);
  }
}
