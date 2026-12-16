/**
 * Pure model for the 1.4 media settings + per-video adjustments.
 * No DB/native imports here so the parsers, presets and aspect geometry
 * are unit-testable (same pattern as upscale-core / fast-scroll).
 */

// ---------- global settings (persisted in the encrypted settings KV) ----------

export type VideoSpeed = 0.5 | 1 | 1.5 | 2;
export type SeekStepSec = 5 | 10 | 15;
export type ForwardBufferSec = 10 | 20 | 40;
export type SwipeSensitivity = 'low' | 'standard' | 'high';
export type ControlsAutoHideSec = 2 | 3 | 5 | 0; // 0 = never
export type FitMode = 'contain' | 'cover' | 'fill';
export type FixedRatio = 'original' | '1:1' | '4:3' | '16:9' | '21:9';

export interface VideoSettings {
  defaultSpeed: VideoSpeed;
  autoplay: boolean;
  loop: boolean;
  resume: boolean;
  controlsAutoHideSec: ControlsAutoHideSec;
  seekStepSec: SeekStepSec;
  swipeSensitivity: SwipeSensitivity;
  forwardBufferSec: ForwardBufferSec;
  defaultFit: FitMode;
  defaultFixedRatio: FixedRatio;
  /** Deferred by admin decision (plan §9.3): present, always false today. */
  backgroundAudio: boolean;
}

export const VIDEO_SETTINGS_DEFAULTS: VideoSettings = {
  defaultSpeed: 1,
  autoplay: true,
  loop: false,
  resume: true,
  controlsAutoHideSec: 3,
  seekStepSec: 10,
  swipeSensitivity: 'standard',
  forwardBufferSec: 20,
  defaultFit: 'contain',
  defaultFixedRatio: 'original',
  backgroundAudio: false,
};

export type ImageFit = 'contain' | 'cover';
export type ImageZoomCap = 3 | 4 | 5;
export type ImageChromeAutoHideSec = 0 | 3 | 5; // 0 = never (1.3.0 design)
export type NeighbourPreload = 0 | 1 | 2;
export type EnhancedDisplayPref = 'highest' | 'x2' | 'x4' | 'original';

export interface ImageSettings {
  defaultFit: ImageFit;
  maxPinchZoom: ImageZoomCap;
  chromeAutoHideSec: ImageChromeAutoHideSec;
  neighbourPreload: NeighbourPreload;
  enhancedDisplay: EnhancedDisplayPref;
}

export const IMAGE_SETTINGS_DEFAULTS: ImageSettings = {
  defaultFit: 'contain',
  maxPinchZoom: 4,
  chromeAutoHideSec: 0,
  neighbourPreload: 1,
  enhancedDisplay: 'highest',
};

// ---------- fail-safe parsing (invalid stored values -> defaults) ----------

function pick<T extends string | number>(raw: string | null, allowed: readonly T[], fallback: T): T {
  if (raw == null) return fallback;
  const asNum = Number(raw);
  for (const value of allowed) {
    if (typeof value === 'number' ? value === asNum : value === raw) return value;
  }
  return fallback;
}

function parseBool(raw: string | null, fallback: boolean): boolean {
  if (raw === '1') return true;
  if (raw === '0') return false;
  return fallback;
}

/** swipe-seek distance per full-width swipe, as a fraction of duration */
export const SWIPE_FRACTION: Record<SwipeSensitivity, number> = {
  low: 0.25,
  standard: 0.5,
  high: 0.75,
};

export function parseVideoSettings(get: (key: string) => string | null): VideoSettings {
  const d = VIDEO_SETTINGS_DEFAULTS;
  return {
    defaultSpeed: pick(get('video.defaultSpeed'), [0.5, 1, 1.5, 2] as const, d.defaultSpeed),
    autoplay: parseBool(get('video.autoplay'), d.autoplay),
    loop: parseBool(get('video.loop'), d.loop),
    resume: parseBool(get('video.resume'), d.resume),
    controlsAutoHideSec: pick(get('video.controlsAutoHideSec'), [0, 2, 3, 5] as const, d.controlsAutoHideSec),
    seekStepSec: pick(get('video.seekStepSec'), [5, 10, 15] as const, d.seekStepSec),
    swipeSensitivity: pick(get('video.swipeSensitivity'), ['low', 'standard', 'high'] as const, d.swipeSensitivity),
    forwardBufferSec: pick(get('video.forwardBufferSec'), [10, 20, 40] as const, d.forwardBufferSec),
    defaultFit: pick(get('video.defaultFit'), ['contain', 'cover', 'fill'] as const, d.defaultFit),
    defaultFixedRatio: pick(get('video.defaultFixedRatio'), ['original', '1:1', '4:3', '16:9', '21:9'] as const, d.defaultFixedRatio),
    backgroundAudio: false, // deferred (§9.3) — never honoured from storage today
  };
}

export function parseImageSettings(get: (key: string) => string | null): ImageSettings {
  const d = IMAGE_SETTINGS_DEFAULTS;
  return {
    defaultFit: pick(get('image.defaultFit'), ['contain', 'cover'] as const, d.defaultFit),
    maxPinchZoom: pick(get('image.maxPinchZoom'), [3, 4, 5] as const, d.maxPinchZoom),
    chromeAutoHideSec: pick(get('image.chromeAutoHideSec'), [0, 3, 5] as const, d.chromeAutoHideSec),
    neighbourPreload: pick(get('image.neighbourPreload'), [0, 1, 2] as const, d.neighbourPreload),
    enhancedDisplay: pick(get('image.enhancedDisplay'), ['highest', 'x2', 'x4', 'original'] as const, d.enhancedDisplay),
  };
}

/** Encode one settings value the way the KV stores it ('1'/'0' for bools). */
export function encodeSettingValue(value: string | number | boolean): string {
  return typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
}

// ---------- per-video adjustments (DB v16 `video_adjustments`) ----------

export type RotationDeg = 0 | 90 | 180 | 270;

export interface VideoAdjustment {
  brightness: number; // -1..1
  contrast: number; // 0.5..1.5
  saturation: number; // 0..2
  warmth: number; // -1..1 (negative = cool)
  rotation: RotationDeg;
  flipH: boolean;
  flipV: boolean;
  /** per-video fit override; 'original' = use the global default */
  fit: FitMode | 'original';
  fixedRatio: FixedRatio;
  /** per-video speed override; null = global default speed */
  speed: VideoSpeed | null;
  resumeMs: number;
  preset: string;
}

export const IDENTITY_ADJUSTMENT: VideoAdjustment = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  warmth: 0,
  rotation: 0,
  flipH: false,
  flipV: false,
  fit: 'original',
  fixedRatio: 'original',
  speed: null,
  resumeMs: 0,
  preset: 'none',
};

export interface AdjustmentPreset extends Omit<VideoAdjustment, 'fit' | 'fixedRatio' | 'speed' | 'resumeMs' | 'preset'> {
  name: string;
  label: string;
}

export const ADJUSTMENT_PRESETS: AdjustmentPreset[] = [
  { name: 'none', label: 'None', brightness: 0, contrast: 1, saturation: 1, warmth: 0, rotation: 0, flipH: false, flipV: false },
  { name: 'vivid', label: 'Vivid', brightness: 0, contrast: 1.15, saturation: 1.5, warmth: 0, rotation: 0, flipH: false, flipV: false },
  { name: 'warm', label: 'Warm', brightness: 0.05, contrast: 1, saturation: 1.1, warmth: 0.6, rotation: 0, flipH: false, flipV: false },
  { name: 'cool', label: 'Cool', brightness: 0, contrast: 1.05, saturation: 0.9, warmth: -0.6, rotation: 0, flipH: false, flipV: false },
  { name: 'mono', label: 'Mono', brightness: 0, contrast: 1.2, saturation: 0, warmth: 0, rotation: 0, flipH: false, flipV: false },
  { name: 'cinema', label: 'Cinema', brightness: -0.1, contrast: 1.25, saturation: 0.85, warmth: 0.25, rotation: 0, flipH: false, flipV: false },
];

export function presetByName(name: string): AdjustmentPreset {
  return ADJUSTMENT_PRESETS.find((p) => p.name === name) ?? ADJUSTMENT_PRESETS[0];
}

const clampNum = (v: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Clamp/validate an untrusted adjustment (DB row, preset merge, UI input). */
export function sanitizeAdjustment(input: Partial<VideoAdjustment> | null | undefined): VideoAdjustment {
  const d = IDENTITY_ADJUSTMENT;
  if (!input) return { ...d };
  const rotation = pick(String(input.rotation ?? ''), [0, 90, 180, 270] as const, d.rotation);
  return {
    brightness: clampNum(Number(input.brightness), -1, 1, d.brightness),
    contrast: clampNum(Number(input.contrast), 0.5, 1.5, d.contrast),
    saturation: clampNum(Number(input.saturation), 0, 2, d.saturation),
    warmth: clampNum(Number(input.warmth), -1, 1, d.warmth),
    rotation,
    flipH: !!input.flipH,
    flipV: !!input.flipV,
    fit: pick(input.fit ?? null, ['contain', 'cover', 'fill', 'original'] as const, d.fit),
    fixedRatio: pick(input.fixedRatio ?? null, ['original', '1:1', '4:3', '16:9', '21:9'] as const, d.fixedRatio),
    speed: input.speed == null ? null : pick(String(input.speed), [0.5, 1, 1.5, 2] as const, null as unknown as VideoSpeed),
    resumeMs: Math.max(0, Math.floor(clampNum(Number(input.resumeMs), 0, Number.MAX_SAFE_INTEGER, 0))),
    preset: typeof input.preset === 'string' && input.preset ? input.preset : d.preset,
  };
}

/** True when only the native GL colour path can realise the adjustment. */
export function hasColourAdjustment(a: VideoAdjustment): boolean {
  return a.brightness !== 0 || a.contrast !== 1 || a.saturation !== 1 || a.warmth !== 0;
}

export function isIdentityAdjustment(a: VideoAdjustment): boolean {
  return !hasColourAdjustment(a) && a.rotation === 0 && !a.flipH && !a.flipV;
}

/** JS transform parts for rotation/flip (compose with both render paths). */
export function adjustmentTransform(a: VideoAdjustment): { rotate: string; scaleX: number; scaleY: number } {
  return {
    rotate: `${a.rotation}deg`,
    scaleX: a.flipH ? -1 : 1,
    scaleY: a.flipV ? -1 : 1,
  };
}

// ---------- aspect geometry ----------

export const FIXED_RATIO_VALUES: Record<Exclude<FixedRatio, 'original'>, number> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
  '21:9': 21 / 9,
};

/** Largest rect of `ratio` (w/h) centred inside a stage; 'original' = stage. */
export function fitRect(stageW: number, stageH: number, ratio: number | null): { width: number; height: number } {
  if (!ratio || !Number.isFinite(ratio) || ratio <= 0 || stageW <= 0 || stageH <= 0) {
    return { width: stageW, height: stageH };
  }
  const stageRatio = stageW / stageH;
  if (stageRatio > ratio) return { width: stageH * ratio, height: stageH };
  return { width: stageW, height: stageW / ratio };
}

/** Effective ratio for a fixed-ratio choice given the media's own ratio. */
export function effectiveRatio(fixed: FixedRatio, mediaW: number, mediaH: number): number | null {
  if (fixed === 'original') return mediaW > 0 && mediaH > 0 ? mediaW / mediaH : null;
  return FIXED_RATIO_VALUES[fixed];
}
