import { sanitizeAdjustment, type VideoAdjustment } from './media-core';

/** Optional end bound: null means the end of the source, not timestamp zero. */
export interface VideoTrimRange {
  startMs: number;
  endMs: number | null;
}

export interface VideoTranscodeOptions extends Partial<VideoTrimRange> {
  onProgress?: (progress: number) => void;
}

/** Validate and normalize a caller/persisted trim range before creating a job. */
export function normalizeTrimRange(
  startMs: number | null | undefined,
  endMs: number | null | undefined,
  durationMs?: number | null,
): VideoTrimRange {
  const duration = durationMs != null && Number.isFinite(durationMs) && durationMs > 0
    ? Math.floor(durationMs)
    : null;
  const clamp = (value: number) => duration == null ? Math.max(0, value) : Math.min(duration, Math.max(0, value));
  const rawStart = Number.isFinite(startMs) ? Math.floor(Number(startMs)) : 0;
  const start = clamp(rawStart);
  let end: number | null = null;
  if (endMs != null) {
    if (!Number.isFinite(endMs)) throw new Error('Trim end must be a valid timestamp');
    end = clamp(Math.floor(Number(endMs)));
    if (end <= start) throw new Error('Trim end must be after trim start');
  }
  if (duration != null && start >= duration) {
    throw new Error('Trim start must be before the end of the video');
  }
  return { startMs: start, endMs: end };
}

export function serializeVideoAdjustment(adjustment: VideoAdjustment): string {
  return JSON.stringify(sanitizeAdjustment(adjustment));
}

/** Parse persisted settings at the DB boundary; corrupt rows fail honestly. */
export function parseVideoAdjustment(json: string): VideoAdjustment {
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('invalid adjustment object');
    }
    return sanitizeAdjustment(value as Partial<VideoAdjustment>);
  } catch {
    throw new Error('Saved export settings are invalid');
  }
}
