import { requireNativeModule } from 'expo';
import QuickCrypto from 'react-native-quick-crypto';
import { Buffer } from 'buffer';
import { Directory, File, Paths } from 'expo-file-system';
import { mediaFileFor } from './vault';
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

function storyVideoKey(story: Story, opts: StoryVideoOpts): string {
  const hash = QuickCrypto.createHash('sha1');
  hash.update(
    Buffer.from(
      `${story.items.map((i) => i.id).join(',')}|${opts.fps}|${opts.fit}|${opts.width}x${opts.height}|v1`
    )
  );
  return hash.digest('hex').slice(0, 24);
}

export async function buildStoryVideo(story: Story, opts: StoryVideoOpts): Promise<string> {
  // cap canvas to shorts-standard 1080x1920 (encoder-safe), preserve aspect, even dims
  let w = Math.max(2, Math.round(opts.width));
  let h = Math.max(2, Math.round(opts.height));
  if (h > 1920) {
    w = Math.round((w * 1920) / h);
    h = 1920;
  }
  if (w > 1080) {
    h = Math.round((h * 1080) / w);
    w = 1080;
  }
  w -= w % 2;
  h -= h % 2;
  const capped = { ...opts, width: w, height: h };
  const key = storyVideoKey(story, capped);
  if (!outDir.exists) outDir.create();
  const out = new File(outDir, `${key}.mp4`);
  if (out.exists && out.size > 1024) return out.uri;

  // >30 images/sec encoded at 60 fps output (one frame per image);
  // <=30 images/sec encoded at 30 fps with each image held across frames.
  const outFps = opts.fps <= 30 ? 30 : 60;
  const framesPerImage = Math.max(1, Math.round(outFps / opts.fps));
  const frames = story.items
    .map((item) => {
      const f = mediaFileFor(item);
      return f.exists ? { uri: f.uri, frames: framesPerImage } : null;
    })
    .filter((f): f is { uri: string; frames: number } => f !== null);
  if (frames.length < 2) throw new Error('Not enough images in this story');
  const encOpts: StoryVideoOpts = { ...capped, onProgress: opts.onProgress };

  const sub = opts.onProgress
    ? Native.addListener('onEncodeProgress', (ev) => {
        if (ev.key === key) opts.onProgress?.(ev.progress);
      })
    : null;
  try {
    await Native.encodeStoryAsync({
      frames,
      width: opts.width,
      height: opts.height,
      fps: outFps,
      fit: opts.fit,
      key,
      outPath: out.uri.replace('file://', ''),
    });
  } finally {
    sub?.remove();
  }
  if (!out.exists) throw new Error('Encoder produced no file');
  return out.uri;
}
