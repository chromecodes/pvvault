import { describe, expect, it } from 'vitest';
import {
  fastScrollDragProgress,
  fastScrollItemIndex,
  fastScrollProgress,
  fastScrollThumbSpan,
} from '../fast-scroll';

describe('fast-scroll geometry', () => {
  it('sizes the thumb from the viewport/content ratio with a grabbable minimum', () => {
    expect(fastScrollThumbSpan(800, 4000, 800)).toBe(160);
    expect(fastScrollThumbSpan(800, 100000, 800)).toBe(56);
    expect(fastScrollThumbSpan(800, 100000, 800, 72)).toBe(72);
    expect(fastScrollThumbSpan(800, 600, 800)).toBe(800);
  });

  it('clamps scroll offsets at both ends', () => {
    expect(fastScrollProgress(-20, 4000, 800)).toBe(0);
    expect(fastScrollProgress(1600, 4000, 800)).toBe(0.5);
    expect(fastScrollProgress(9999, 4000, 800)).toBe(1);
    expect(fastScrollProgress(100, 600, 800)).toBe(1);
  });

  it('maps drag positions through the full thumb travel', () => {
    expect(fastScrollDragProgress(0, 800, 160)).toBe(0);
    expect(fastScrollDragProgress(80, 800, 160)).toBe(0);
    expect(fastScrollDragProgress(400, 800, 160)).toBe(0.5);
    expect(fastScrollDragProgress(720, 800, 160)).toBe(1);
    expect(fastScrollDragProgress(800, 800, 160)).toBe(1);
  });

  it('keeps the grabbed point under the finger when dragging the thumb', () => {
    // Grabbed 20px below the thumb top at 50%: the thumb stays at 50%.
    expect(fastScrollDragProgress(320 + 20, 800, 160, 20)).toBe(0.5);
    // Moving 64px down (10% of the 640px travel) moves the thumb by 10%.
    expect(fastScrollDragProgress(320 + 20 + 64, 800, 160, 20)).toBe(0.6);
    // A grab offset of 0 behaves like grabbing the very top of the thumb.
    expect(fastScrollDragProgress(320, 800, 160, 0)).toBe(0.5);
  });

  it('maps progress to valid item indices', () => {
    expect(fastScrollItemIndex(0, 100)).toBe(0);
    expect(fastScrollItemIndex(0.5, 100)).toBe(50);
    expect(fastScrollItemIndex(1, 100)).toBe(99);
    expect(fastScrollItemIndex(0.5, 0)).toBe(-1);
  });
});
