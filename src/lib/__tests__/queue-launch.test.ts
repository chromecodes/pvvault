import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { applyLaunchQueueRecovery, type QueueTable } from '../queue-launch';

function makeDb(): DatabaseSync {
  return new DatabaseSync(':memory:');
}

function adapter(db: DatabaseSync) {
  return {
    runAsync: async (sql: string, params?: unknown[]) => {
      if (params === undefined) return db.prepare(sql).run();
      return db.prepare(sql).run(...(params as never[]));
    },
  };
}

function seed(db: DatabaseSync, table: QueueTable): void {
  db.exec(`
    CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `);
  const insert = db.prepare(
    `INSERT INTO ${table} (id, status, error, cancel_requested, updated_at) VALUES (?, ?, ?, ?, 0)`
  );
  insert.run('running-canceled', 'running', 'stale', 1);
  insert.run('running-crashed', 'running', 'stale', 0);
  insert.run('queued-canceled', 'queued', null, 1);
  insert.run('queued', 'queued', null, 0);
  insert.run('done', 'done', null, 0);
  insert.run('failed', 'failed', 'boom', 0);
}

function rows(db: DatabaseSync, table: QueueTable): Record<string, { status: string; error: string | null; cancel_requested: number }> {
  const out: Record<string, { status: string; error: string | null; cancel_requested: number }> = {};
  const all = db.prepare(`SELECT id, status, error, cancel_requested FROM ${table}`).all() as {
    id: string;
    status: string;
    error: string | null;
    cancel_requested: number;
  }[];
  for (const row of all) out[row.id] = row;
  return out;
}

describe('launch queue recovery', () => {
  for (const table of ['import_queue', 'upscale_queue', 'video_transcode_queue'] as QueueTable[]) {
    it(`keeps cancel intent and requeues plain crash orphans (${table})`, async () => {
      const db = makeDb();
      seed(db, table);
      await applyLaunchQueueRecovery(adapter(db), table, 1234);

      const after = rows(db, table);
      expect(after['running-canceled']).toMatchObject({
        status: 'canceled',
        error: null,
        cancel_requested: 0,
      });
      expect(after['running-crashed']).toMatchObject({ status: 'queued', cancel_requested: 0 });
      expect(after['queued-canceled']).toMatchObject({
        status: 'canceled',
        cancel_requested: 0,
      });
      expect(after['queued'].status).toBe('queued');
      expect(after['done'].status).toBe('done');
      expect(after['failed']).toMatchObject({ status: 'failed', error: 'boom' });

      const stamps = db
        .prepare(`SELECT id, updated_at FROM ${table} WHERE status = 'queued'`)
        .all() as { id: string; updated_at: number }[];
      // Only the recovered row was touched; an untouched queue keeps its clock.
      const crashed = stamps.find((r) => r.id === 'running-crashed');
      const queued = stamps.find((r) => r.id === 'queued');
      expect(crashed?.updated_at).toBe(1234);
      expect(queued?.updated_at).toBe(0);
      db.close();
    });
  }
});
