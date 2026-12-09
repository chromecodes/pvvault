/**
 * Shared display wording for the background import queue (banner + queue
 * screen) so both surfaces never drift apart.
 */

export interface LiveQueuePhase {
  phase: 'extract' | 'encrypt' | 'embed';
  done: number;
  /** 0 while the total is unknown (still streaming the archive) */
  total: number;
}

/** Short status for the floating banner. */
export function liveStatusLabel(live: LiveQueuePhase): string {
  if (live.phase === 'embed') {
    return live.total > 0 ? `Indexing ${live.done}/${live.total}` : 'Indexing new items…';
  }
  return live.total > 0 ? `Importing ${live.done}/${live.total}` : `Importing · ${live.done} files`;
}

/** Longer status for a queue row while its job is running. */
export function liveRowLabel(live: LiveQueuePhase): string {
  if (live.phase === 'embed') {
    return live.total > 0 ? `Indexing ${live.done}/${live.total}…` : 'Indexing new items…';
  }
  if (live.phase === 'extract') {
    return live.total > 0 ? `${live.done} / ${live.total} files` : `${live.done} files extracted`;
  }
  return `Importing ${live.done} / ${live.total} files`;
}

export interface FinishedJobCounts {
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  imported: number;
  failed: number;
}

/** Status line for a queue row that is not live right now. */
export function jobStatusLabel(job: FinishedJobCounts): string {
  switch (job.status) {
    case 'done':
      return job.failed > 0 ? `${job.imported} added · ${job.failed} failed` : `${job.imported} added`;
    case 'failed':
      return 'Import failed';
    case 'canceled':
      return 'Canceled';
    case 'running':
      return 'Importing…';
    default:
      return 'Waiting';
  }
}
