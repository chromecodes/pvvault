import { requireNativeModule } from 'expo';
import { File } from 'expo-file-system';
import { mediaFileFor, vaultDerivedDir } from './vault';
import { withKeepAlive, updateKeepAlive } from './background-keepalive';
import { waitForMemoryHeadroom } from './memory-limiter';
import type { VaultItem } from './types';
import type { VideoAdjustment } from './media-core';
import type { VideoTrimRange } from './video-transcode-core';

const Native = (() => {
  try {
    return requireNativeModule('StoryEncoder') as {
      transcodeVideoAsync: (options: Record<string, unknown>) => Promise<string>;
      addListener: (event: string, cb: (ev: { key?: string; progress: number }) => void) => { remove: () => void };
    };
  } catch {
    return null;
  }
})();

/** Derived (adjusted/transcoded) copy for an item: `derived/<id>.adj.mp4`. */
export function derivedFileFor(item: VaultItem): File {
  return new File(vaultDerivedDir, `${item.id}.adj.mp4`);
}

export function hasDerivedCopy(item: VaultItem): boolean {
  try { return derivedFileFor(item).exists; } catch { return false; }
}

export interface ExecuteVideoTranscodeOptions extends VideoTrimRange {
  /** Durable job id, used to route native progress to the correct worker. */
  key: string;
  onProgress?: (progress: number) => void;
}

/**
 * Execute one native transcode. Queueing, durability and caller completion are
 * owned by video-transcode-queue.ts; this adapter owns only Expo/native/filesystem
 * boundaries. The source is never modified.
 */
export async function executeVideoTranscode(
  item: VaultItem,
  adjustment: VideoAdjustment,
  options: ExecuteVideoTranscodeOptions,
): Promise<string> {
  if (!Native) throw new Error('Transcoder unavailable in this build');
  if (!vaultDerivedDir.exists) vaultDerivedDir.create({ intermediates: true, idempotent: true });
  const src = mediaFileFor(item);
  if (!src.exists) throw new Error('Source file missing');
  const out = derivedFileFor(item);
  const sub = Native.addListener('onTranscodeProgress', (ev) => {
    if (ev.key !== options.key) return;
    updateKeepAlive('video-transcode', { label: 'Transcoding video…', progress: ev.progress });
    options.onProgress?.(ev.progress);
  });
  try {
    return await withKeepAlive('video-transcode', { label: 'Transcoding video…' }, async () => {
      await waitForMemoryHeadroom('video-transcode');
      return Native.transcodeVideoAsync({
        srcPath: src.uri,
        outPath: out.uri.replace(/^file:\/\//, ''),
        key: options.key,
        startMs: options.startMs,
        // Null means source end. Do not send zero: native treats it as a real PTS.
        ...(options.endMs == null ? {} : { endMs: options.endMs }),
        brightness: adjustment.brightness,
        contrast: adjustment.contrast,
        saturation: adjustment.saturation,
        warmth: adjustment.warmth,
        rotation: adjustment.rotation,
        flipH: adjustment.flipH,
        flipV: adjustment.flipV,
      });
    });
  } finally {
    sub?.remove();
  }
}
