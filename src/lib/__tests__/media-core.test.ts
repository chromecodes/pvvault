import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENT_PRESETS,
  IDENTITY_ADJUSTMENT,
  IMAGE_SETTINGS_DEFAULTS,
  VIDEO_SETTINGS_DEFAULTS,
  effectiveRatio,
  encodeSettingValue,
  fitRect,
  hasColourAdjustment,
  isIdentityAdjustment,
  parseImageSettings,
  parseVideoSettings,
  presetByName,
  sanitizeAdjustment,
} from '../media-core';

const from = (map: Record<string, string>) => (key: string) => map[key] ?? null;

describe('media settings parsing (fail-safe)', () => {
  it('defaults when nothing is stored', () => {
    expect(parseVideoSettings(from({}))).toEqual(VIDEO_SETTINGS_DEFAULTS);
    expect(parseImageSettings(from({}))).toEqual(IMAGE_SETTINGS_DEFAULTS);
  });

  it('reads valid stored values', () => {
    const video = parseVideoSettings(from({
      'video.defaultSpeed': '1.5',
      'video.autoplay': '0',
      'video.loop': '1',
      'video.controlsAutoHideSec': '5',
      'video.seekStepSec': '15',
      'video.swipeSensitivity': 'high',
      'video.forwardBufferSec': '40',
      'video.defaultFit': 'cover',
      'video.defaultFixedRatio': '16:9',
    }));
    expect(video.defaultSpeed).toBe(1.5);
    expect(video.autoplay).toBe(false);
    expect(video.loop).toBe(true);
    expect(video.controlsAutoHideSec).toBe(5);
    expect(video.seekStepSec).toBe(15);
    expect(video.swipeSensitivity).toBe('high');
    expect(video.forwardBufferSec).toBe(40);
    expect(video.defaultFit).toBe('cover');
    expect(video.defaultFixedRatio).toBe('16:9');
  });

  it('falls back to defaults on garbage', () => {
    const video = parseVideoSettings(from({
      'video.defaultSpeed': '3',
      'video.autoplay': 'yes',
      'video.seekStepSec': '7',
      'video.swipeSensitivity': 'turbo',
      'video.defaultFit': 'squish',
    }));
    expect(video.defaultSpeed).toBe(VIDEO_SETTINGS_DEFAULTS.defaultSpeed);
    expect(video.autoplay).toBe(VIDEO_SETTINGS_DEFAULTS.autoplay);
    expect(video.seekStepSec).toBe(VIDEO_SETTINGS_DEFAULTS.seekStepSec);
    expect(video.swipeSensitivity).toBe('standard');
    expect(video.defaultFit).toBe('contain');
  });

  it('background audio is never honoured from storage (deferred §9.3)', () => {
    expect(parseVideoSettings(from({ 'video.backgroundAudio': '1' })).backgroundAudio).toBe(false);
  });

  it('image settings parse + encode round-trip', () => {
    const image = parseImageSettings(from({
      'image.defaultFit': 'cover',
      'image.maxPinchZoom': '5',
      'image.chromeAutoHideSec': '3',
      'image.neighbourPreload': '2',
      'image.enhancedDisplay': 'x4',
    }));
    expect(image).toEqual({
      defaultFit: 'cover', maxPinchZoom: 5, chromeAutoHideSec: 3,
      neighbourPreload: 2, enhancedDisplay: 'x4',
    });
    expect(encodeSettingValue(true)).toBe('1');
    expect(encodeSettingValue(false)).toBe('0');
    expect(encodeSettingValue(20)).toBe('20');
  });
});

describe('adjustments', () => {
  it('identity adjustment is identity', () => {
    expect(isIdentityAdjustment(IDENTITY_ADJUSTMENT)).toBe(true);
    expect(hasColourAdjustment(IDENTITY_ADJUSTMENT)).toBe(false);
  });

  it('clamps out-of-range colour values', () => {
    const a = sanitizeAdjustment({ brightness: 5, contrast: 9, saturation: -2, warmth: 3 });
    expect(a.brightness).toBe(1);
    expect(a.contrast).toBe(1.5);
    expect(a.saturation).toBe(0);
    expect(a.warmth).toBe(1);
    expect(hasColourAdjustment(a)).toBe(true);
  });

  it('rotation/flip alone are not colour adjustments', () => {
    const a = sanitizeAdjustment({ rotation: 90, flipH: true });
    expect(a.rotation).toBe(90);
    expect(hasColourAdjustment(a)).toBe(false);
    expect(isIdentityAdjustment(a)).toBe(false);
  });

  it('invalid rotation/speed fall back', () => {
    const a = sanitizeAdjustment({ rotation: 45 as never, speed: 3 as never });
    expect(a.rotation).toBe(0);
    expect(a.speed).toBeNull();
  });

  it('presets are in-range and lookup falls back to none', () => {
    for (const p of ADJUSTMENT_PRESETS) {
      const clean = sanitizeAdjustment(p);
      expect(clean.brightness).toBe(p.brightness);
      expect(clean.contrast).toBe(p.contrast);
    }
    expect(presetByName('nope').name).toBe('none');
    expect(presetByName('vivid').saturation).toBe(1.5);
  });
});

describe('aspect geometry', () => {
  it('fitRect centres the largest rect of the target ratio', () => {
    expect(fitRect(800, 600, 1)).toEqual({ width: 600, height: 600 });
    expect(fitRect(800, 600, 16 / 9).width).toBeCloseTo(800);
    expect(fitRect(800, 600, null)).toEqual({ width: 800, height: 600 });
    expect(fitRect(0, 600, 1)).toEqual({ width: 0, height: 600 });
  });

  it('effectiveRatio resolves original vs fixed', () => {
    expect(effectiveRatio('original', 1920, 1080)).toBeCloseTo(16 / 9);
    expect(effectiveRatio('original', 0, 0)).toBeNull();
    expect(effectiveRatio('21:9', 1920, 1080)).toBeCloseTo(21 / 9);
  });
});
