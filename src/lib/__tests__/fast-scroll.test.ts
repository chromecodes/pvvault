import { describe, expect, it } from 'vitest';
import {
  fastScrollItemIndex,
  fastScrollProgressFromDelta,
  fastScrollProgressFromOffset,
  fastScrollThumbSpan,
} from '../fast-scroll';

describe('fast-scroll geometry', () => {
  it('sizes the thumb proportionally with a floor and a track cap', () => {
    expect(fastScrollThumbSpan(800, 4000, 800)).toBe(160);
    expect(fastScrollThumbSpan(800, 100000, 800)).toBe(56);
    expect(fastScrollThumbSpan(800, 100000, 800, 72)).toBe(72);
    expect(fastScrollThumbSpan(800, 600, 800)).toBe(800);
  });

  it('maps content offsets to clamped progress', () => {
    expect(fastScrollProgressFromOffset(-20, 4000, 800)).toBe(0);
    expect(fastScrollProgressFromOffset(1600, 4000, 800)).toBe(0.5);
    expect(fastScrollProgressFromOffset(9999, 4000, 800)).toBe(1);
  });

  it('maps an item index from progress', () => {
    expect(fastScrollItemIndex(0, 100)).toBe(0);
    expect(fastScrollItemIndex(0.5, 100)).toBe(50);
    expect(fastScrollItemIndex(1, 100)).toBe(99);
    expect(fastScrollItemIndex(0.5, 0)).toBe(-1);
  });
});

describe('fast-scroll hold (single fast mode until release)', () => {
  // Track 800 tall, thumb 160 → travel 640.
  it('moves progress by finger delta from the grab anchor, wherever the finger is', () => {
    expect(fastScrollProgressFromDelta(0.5, 0, 640)).toBe(0.5);
    expect(fastScrollProgressFromDelta(0.5, 64, 640)).toBe(0.6);
    expect(fastScrollProgressFromDelta(0.5, -320, 640)).toBe(0);
    // A long stroke that started on the thumb and ends over the screen
    // centre is still pure delta: same dy, same progress, no hand-over.
    expect(fastScrollProgressFromDelta(0, 533, 640)).toBeCloseTo(533 / 640);
  });

  it('clamps at both ends instead of overshooting past the track', () => {
    expect(fastScrollProgressFromDelta(0.9, 640, 640)).toBe(1);
    expect(fastScrollProgressFromDelta(0.1, -640, 640)).toBe(0);
    expect(fastScrollProgressFromDelta(0, 99999, 640)).toBe(1);
  });

  it('does not move when there is no thumb travel', () => {
    expect(fastScrollProgressFromDelta(0.4, 200, 0)).toBe(0.4);
  });

  it('a rail grab outside the thumb anchors at current progress (no jump)', () => {
    // Grabbing the rail mid-list then dragging 64dp moves exactly 64dp of
    // thumb travel from where the list already is — never to the finger.
    expect(fastScrollProgressFromDelta(0.3, 64, 640)).toBe(0.4);
    expect(fastScrollProgressFromDelta(0.3, -64, 640)).toBeCloseTo(0.2);
  });
});
