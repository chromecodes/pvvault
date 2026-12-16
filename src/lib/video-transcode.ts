import { requireNativeModule } from 'expo';
import { File } from 'expo-file-system';
import { mediaFileFor, vaultDerivedDir } from './vault';
import { withKeepAlive, updateKeepAlive } from './background-keepalive';
import { waitForMemoryHeadroom } from './memory-limiter';
import type { VaultItem } from './types';
import type { VideoAdjustment } from './media-core';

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

export interface TranscodeOptions {
  startMs?: number;
  endMs?: number;
  onProgress?: (p: number) => void;
}

/** Derived (adjusted/transcoded) copy for an item: `derived/<id>.adj.mp4`. */
export function derivedFileFor(item: VaultItem): File {
  return new File(vaultDerivedDir, `${item.id}.adj.mp4`);
}

export function hasDerivedCopy(item: VaultItem): boolean {
  try { return derivedFileFor(item).exists; } catch { return false; }
}

// Single-flight: transcodes are heavy (decode+encode); never run two.
let inFlight: Promise<string> | null = null;

/**
 * Transcodes a compatible/adjusted copy of a video (1.4.2). Bakes the
 * colour adjustment + rotation/flip into H.264, copies compatible AAC
 * audio, applies trim bounds. The original file is never modified.
 * Resolves with the derived file URI.
 */
export function transcodeVideoCopy(item: VaultItem, adj: VideoAdjustment, opts: TranscodeOptions = {}): Promise<string> {
  if (inFlight) return inFlight;
  inFlight = runTranscode(item, adj, opts).finally(() => { inFlight = null; });
  return inFlight;
}

async function runTranscode(item: VaultItem, adj: VideoAdjustment, opts: TranscodeOptions): Promise<string> {
  if (!Native) throw new Error('Transcoder unavailable in this build');
  if (!vaultDerivedDir.exists) vaultDerivedDir.create({ intermediates: true, idempotent: true });
  const src = mediaFileFor(item);
  if (!src.exists) throw new Error('Source file missing');
  const out = derivedFileFor(item);
  const key = `transcode-${item.id}`;
  const sub = Native.addListener('onTranscodeProgress', (ev) => {
    if (ev.key !== key) return;
    updateKeepAlive('video-transcode', { label: 'Transcoding video…', progress: ev.progress });
    opts.onProgress?.(ev.progress);
  });
  try {
    return await withKeepAlive('video-transcode', { label: 'Transcoding video…' }, async () => {
      await waitForMemoryHeadroom('video-transcode');
      return Native.transcodeVideoAsync({
        srcPath: src.uri,
        outPath: out.uri.replace('file://', ''),
        key,
        startMs: opts.startMs ?? 0,
        endMs: opts.endMs ?? 0,
        brightness: adj.brightness,
        contrast: adj.contrast,
        saturation: adj.saturation,
        warmth: adj.warmth,
        rotation: adj.rotation,
        flipH: adj.flipH,
        flipV: adj.flipV,
      });
    });
  } finally {
    sub?.remove();
  }
}
