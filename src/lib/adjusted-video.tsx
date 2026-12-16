import { Platform } from 'react-native';
import { requireNativeModule, requireNativeView } from 'expo';
import type { ComponentType } from 'react';

/**
 * JS bridge for the 1.4 Path A native GL player (`modules/video-player`).
 * Android-only; every export degrades to null/no-op when the native view
 * is unavailable (Expo Go, iOS, simulator) so VideoPlayer falls back to
 * the proven expo-video path.
 */

export interface AdjustedPositionEvent {
  positionMs: number;
  durationMs: number;
  playing: boolean;
  bufferedMs: number;
  ended: boolean;
}

export interface AdjustedErrorEvent {
  message: string;
  code?: string;
}

export interface AdjustedVideoViewProps {
  sourceUri?: string | null;
  playing?: boolean;
  playbackRate?: number;
  volume?: number;
  muted?: boolean;
  loop?: boolean;
  seekMs?: number;
  seekNonce?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
  contentFit?: 'contain' | 'cover' | 'fill';
  bufferSec?: number;
  onPosition?: (event: { nativeEvent: AdjustedPositionEvent }) => void;
  onError?: (event: { nativeEvent: AdjustedErrorEvent }) => void;
  style?: object;
}

let CachedView: ComponentType<AdjustedVideoViewProps> | null | undefined;

/** The native GL view component, or null when unavailable on this platform/build. */
export function adjustedVideoView(): ComponentType<AdjustedVideoViewProps> | null {
  if (CachedView !== undefined) return CachedView;
  if (Platform.OS !== 'android') { CachedView = null; return null; }
  try {
    CachedView = requireNativeView('AdjustedVideoPlayer', 'AdjustedVideoView') as ComponentType<AdjustedVideoViewProps>;
  } catch {
    CachedView = null;
  }
  return CachedView;
}

export interface CodecCapability {
  mime: string;
  name: string;
  hardware: boolean;
}

/** Runtime codec probe (plan Phase 0): cached after the first call. */
let codecProbeCache: Promise<CodecCapability[]> | null = null;
export function probeCodecs(): Promise<CodecCapability[]> {
  if (!codecProbeCache) {
    codecProbeCache = (async () => {
      if (Platform.OS !== 'android') return [];
      try {
        const mod = requireNativeModule('AdjustedVideoPlayer') as {
          probeCodecs: () => Promise<CodecCapability[]>;
        };
        const result = await mod.probeCodecs();
        return Array.isArray(result) ? result : [];
      } catch {
        return [];
      }
    })();
  }
  return codecProbeCache;
}

/** Human line for the error state, e.g. "AV1: software only". */
export async function codecWarningForMime(mime: string | undefined): Promise<string | null> {
  if (!mime) return null;
  const codecs = await probeCodecs();
  const matches = codecs.filter((c) => c.mime === mime);
  if (matches.length === 0) return 'codec not listed on this device';
  if (matches.every((c) => !c.hardware)) return `${mime} is software-decoded on this device — playback may stutter`;
  return null;
}
