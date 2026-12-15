import { describe, expect, it } from 'vitest';
import {
  fastScrollGrabMode,
  fastScrollItemIndex,
  fastScrollModeForPointer,
  fastScrollPanOffset,
  fastScrollProgressFromDelta,
  fastScrollProgressFromOffset,
  fastScrollThumbSpan,
  FAST_SCROLL_PAN_ENTER_FROM_RIGHT,
  FAST_SCROLL_PAN_EXIT_FROM_RIGHT,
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

describe('fast-scroll delta dragging (no absolute-position snapping)', () => {
  // Track 800 tall, thumb 160 → travel 640.
  it('moves progress by finger delta from the anchor, 1:1 with thumb travel', () => {
    expect(fastScrollProgressFromDelta(0.5, 0, 640)).toBe(0.5);
    expect(fastScrollProgressFromDelta(0.5, 64, 640)).toBe(0.6);
    expect(fastScrollProgressFromDelta(0.5, -320, 640)).toBe(0);
  });

  it('clamps at both ends instead of overshooting when the finger leaves the track', () => {
    expect(fastScrollProgressFromDelta(0.9, 640, 640)).toBe(1);
    expect(fastScrollProgressFromDelta(0.1, -640, 640)).toBe(0);
    expect(fastScrollProgressFromDelta(0, 99999, 640)).toBe(1);
  });

  it('does not move when there is no thumb travel', () => {
    expect(fastScrollProgressFromDelta(0.4, 200, 0)).toBe(0.4);
  });
});

describe('fast-scroll grab mode (where the touch lands)', () => {
  // Thumb occupies y 320..480.
  it('starts fast mode on the thumb, pan mode anywhere else on the rail', () => {
    expect(fastScrollGrabMode(400, 320, 160)).toBe('fast');
    expect(fastScrollGrabMode(320 - 14, 320, 160)).toBe('fast');
    expect(fastScrollGrabMode(480 + 14, 320, 160)).toBe('fast');
    expect(fastScrollGrabMode(320 - 15, 320, 160)).toBe('pan');
    expect(fastScrollGrabMode(700, 320, 160)).toBe('pan');
    expect(fastScrollGrabMode(0, 320, 160)).toBe('pan');
  });
});

describe('fast-scroll pan mode (natural scrolling from the centre)', () => {
  it('scrolls the offset 1:1 against the finger, like a native list', () => {
    expect(fastScrollPanOffset(1000, 200, 3200)).toBe(800); // finger down → earlier items
    expect(fastScrollPanOffset(1000, -300, 3200)).toBe(1300); // finger up → later items
    expect(fastScrollPanOffset(1000, 0, 3200)).toBe(1000);
  });

  it('clamps to the content ends', () => {
    expect(fastScrollPanOffset(100, 500, 3200)).toBe(0);
    expect(fastScrollPanOffset(3100, -500, 3200)).toBe(3200);
  });
});

describe('fast-scroll mode switching by pointer position', () => {
  const width = 400;

  it('switches fast → pan only after the pointer leaves the rail zone', () => {
    expect(fastScrollModeForPointer(width - 10, width, 'fast')).toBe('fast');
    expect(fastScrollModeForPointer(width - FAST_SCROLL_PAN_ENTER_FROM_RIGHT - 1, width, 'fast')).toBe('pan');
    expect(fastScrollModeForPointer(100, width, 'fast')).toBe('pan');
  });

  it('switches pan → fast only back inside the rail zone (hysteresis, no flicker)', () => {
    // Between the exit and enter thresholds the current mode sticks.
    expect(fastScrollModeForPointer(width - 130, width, 'pan')).toBe('pan');
    expect(fastScrollModeForPointer(width - FAST_SCROLL_PAN_EXIT_FROM_RIGHT + 1, width, 'fast')).toBe('fast');
    expect(fastScrollModeForPointer(width - FAST_SCROLL_PAN_EXIT_FROM_RIGHT - 1, width, 'pan')).toBe('pan');
    expect(fastScrollModeForPointer(width - 5, width, 'pan')).toBe('fast');
  });

  it('keeps the current mode for unusable pointer values', () => {
    expect(fastScrollModeForPointer(Number.NaN, width, 'pan')).toBe('pan');
    expect(fastScrollModeForPointer(100, 0, 'fast')).toBe('fast');
  });
});
