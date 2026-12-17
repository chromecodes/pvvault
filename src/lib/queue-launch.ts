/**
 * Launch-time recovery for the persistent job queues.
 *
 * Queue tables keep a row across process death. A row left `running` by a
 * killed process is a crash orphan and goes back to `queued`; but if the user
 * had already pressed Cancel, the persisted intent must win — the job is marked
 * `canceled` instead of silently resuming (v1.2.5 / S4).
 *
 * Kept dependency-free (only a structural DB adapter) so the SQL is unit-tested
 * against `node:sqlite` without importing expo-sqlite or the native queues.
 */

export type QueueTable = 'import_queue' | 'upscale_queue' | 'video_transcode_queue';

/** Minimal subset of expo-sqlite's database used here. */
interface QueueLaunchDb {
  runAsync(sql: string, params: unknown[]): Promise<unknown>;
}

export async function applyLaunchQueueRecovery<Db extends object>(
  database: Db,
  table: QueueTable,
  now: number = Date.now()
): Promise<void> {
  const db = database as unknown as QueueLaunchDb;
  // User cancel intent wins over crash-resume, for both queued and running rows.
  await db.runAsync(
    `UPDATE ${table}
        SET status = 'canceled', error = NULL, cancel_requested = 0, updated_at = ?
      WHERE status IN ('queued','running') AND cancel_requested = 1`,
    [now]
  );
  // Everything else that was running belonged to the dead process.
  await db.runAsync(
    `UPDATE ${table} SET status = 'queued', updated_at = ? WHERE status = 'running'`,
    [now]
  );
}
