import { describe, expect, it } from 'vitest';
import { IDENTITY_ADJUSTMENT } from '../media-core';
import {
  normalizeTrimRange,
  parseVideoAdjustment,
  serializeVideoAdjustment,
} from '../video-transcode-core';

describe('video transcode trim validation', () => {
  it('keeps a full-length export unbounded', () => {
    expect(normalizeTrimRange(undefined, undefined, 8_000)).toEqual({ startMs: 0, endMs: null });
  });

  it('normalizes and clamps a bounded trim to the source duration', () => {
    expect(normalizeTrimRange(1_000.8, 9_000.2, 8_000)).toEqual({ startMs: 1_000, endMs: 8_000 });
  });

  it('allows a start-only trim through the source end', () => {
    expect(normalizeTrimRange(2_000, null, 8_000)).toEqual({ startMs: 2_000, endMs: null });
  });

  it('rejects empty, inverted, and out-of-duration ranges', () => {
    expect(() => normalizeTrimRange(1_000, 1_000, 8_000)).toThrow('after trim start');
    expect(() => normalizeTrimRange(2_000, 1_000, 8_000)).toThrow('after trim start');
    expect(() => normalizeTrimRange(8_000, null, 8_000)).toThrow('before the end');
  });

  it('rejects invalid persisted timestamps instead of passing them to native', () => {
    expect(() => normalizeTrimRange(0, Number.NaN, 8_000)).toThrow('valid timestamp');
  });
});

describe('persisted video adjustments', () => {
  it('round-trips sanitized export settings', () => {
    const parsed = parseVideoAdjustment(serializeVideoAdjustment({
      ...IDENTITY_ADJUSTMENT,
      brightness: 0.25,
      saturation: 0,
      rotation: 90,
      preset: 'mono',
    }));
    expect(parsed.brightness).toBe(0.25);
    expect(parsed.saturation).toBe(0);
    expect(parsed.rotation).toBe(90);
    expect(parsed.preset).toBe('mono');
  });

  it('fails honestly for corrupted persisted JSON', () => {
    expect(() => parseVideoAdjustment('{broken')).toThrow('Saved export settings are invalid');
    expect(() => parseVideoAdjustment('[]')).toThrow('Saved export settings are invalid');
  });
});
