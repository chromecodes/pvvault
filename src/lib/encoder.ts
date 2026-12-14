import { requireNativeModule } from 'expo';
import QuickCrypto from 'react-native-quick-crypto';
import { Buffer } from 'buffer';
import { Directory, File, Paths } from 'expo-file-system';
import { mediaFileFor } from './vault';
import { updateKeepAlive, withKeepAlive } from './background-keepalive';
import { waitForMemoryHeadroom } from './memory-limiter';
import type { Story, StoryFit } from './types';

const Native = requireNativeModule('StoryEncoder') as {
  encodeStoryAsync: (options: Record<string, unknown>) => Promise<string>;
  addListener: (
    event: string,
    cb: (ev: { key?: string; progress: number }) => void
  ) => { remove: () => void };
};

/**
 * Builds (and caches) a story's MP4 "short" from the ORIGINAL full-resolution
 * files — native MediaCodec encode, so playback is true video.
 * fps semantics: images per second (120 fps = 120 images in one second,
 * capped at 60 by the encoder).
 */
export interface StoryVideoOpts {
  fps: number;
  fit: StoryFit;
  width: number;
  height: number;
  onProgress?: (p: number) => void;
}

const outDir = new Directory(Paths.cache, 'stories');

/** Duration each image occupies in the encoded video (seconds). */
export function storyImageDurationSec(fps: number): number {
  const outFps = fps <= 30 ? 30 : 60;
  const framesPerImage = Math.max(1, Math.round(outFps / fps));
  return framesPerImage / outFps;
}

/** Stable video cache key: story order + speed + fit (order-aware => reorders re-encode). */
export function storyVideoKey(story: Story, opts: StoryVideoOpts): string {
  const hash = QuickCrypto.createHash('sha1');
  hash.update(
    Buffer.from(
      `${story.items.map((i) => i.id).join(',')}|${opts.fps}|${opts.fit}|${opts.width}x${opts.height}|v1`
    )
  );
  return hash.digest('hex').slice(0, 24);
}

// Concurrent requests for the same video key share one encode (the player and
// the export sheet can both ask for it; the native encoder must not run twice).
const inFlight = new Map<string, Promise<string>>();

/** Builds (and caches) a story's MP4. Deduplicates concurrent encodes by key. */
export function buildStoryVideo(story: Story, opts: StoryVideoOpts): Promise<string> {
  // Shorts canvas is FIXED 1080x1920 portrait — independent of the app window
  // (window-derived sizes produce low-res videos and encoder edge cases).
  const capped = { ...opts, width: 1080, height: 1920 };
  const key = storyVideoKey(story, capped);
  const running = inFlight.get(key);
  if (running) return running;
  const task = encodeStoryVideo(story, capped, key).finally(() => inFlight.delete(key));
  inFlight.set(key, task);
  return task;
}

async function encodeStoryVideo(story: Story, capped: StoryVideoOpts, key: string): Promise<string> {
  if (!outDir.exists) outDir.create();
  const out = new File(outDir, `${key}.mp4`);
  if (out.exists && out.size > 1024) return out.uri;

  // >30 images/sec encoded at 60 fps output (one frame per image);
  // <=30 images/sec encoded at 30 fps with each image held across frames.
  const outFps = capped.fps <= 30 ? 30 : 60;
  const framesPerImage = Math.max(1, Math.round(outFps / capped.fps));
  const frames = story.items
    .map((item) => {
      const f = mediaFileFor(item);
      return f.exists ? { uri: f.uri, frames: framesPerImage } : null;
    })
    .filter((f): f is { uri: string; frames: number } => f !== null);
  if (frames.length < 2) throw new Error('Not enough images in this story');

  const sub = Native.addListener('onEncodeProgress', (ev) => {
    if (ev.key !== key) return;
    updateKeepAlive('story-encode', {
      label: 'Building story video…',
      progress: ev.progress,
    });
    capped.onProgress?.(ev.progress);
  });
  try {
    // Hold the foreground service for the whole native encode so building a
    // story keeps working after the app is backgrounded/screen-off.
    await withKeepAlive('story-encode', { label: 'Building story video…' }, async () => {
      await waitForMemoryHeadroom('story-encode');
      return Native.encodeStoryAsync({
        frames,
        width: capped.width,
        height: capped.height,
        fps: outFps,
        fit: capped.fit,
        key,
        outPath: out.uri.replace('file://', ''),
      });
    });
  } finally {
    sub?.remove();
  }
  if (!out.exists) throw new Error('Encoder produced no file');
  return out.uri;
}
