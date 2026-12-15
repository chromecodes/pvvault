/**
 * Pure geometry/interaction math for the gallery fast scroller.
 *
 * Interaction model (rebuilt from scratch after the previous component
 * snapped to the end whenever the finger drifted off the rail):
 *
 * - Only a direct grab on the thumb starts a fast-scroll drag. A drag that
 *   starts on the rail outside the thumb becomes a locked natural pan drag
 *   (1:1 under the finger, like a list scroll) and never switches to fast
 *   mode or jumps. (The rail strip is a sibling overlay above the list, so
 *   touches on it cannot fall through to the list — handling them as pan is
 *   what keeps rail scrolls working without ever snapping.)
 * - While dragging, the thumb follows the finger's *delta* from the grab
 *   point, never its absolute position. The finger may be over the rail,
 *   beyond the screen edges, or anywhere else; horizontal position does not
 *   affect the mapping, so the thumb can never snap to an end because the
 *   finger left the strip.
 * - If the moving pointer leaves the rail zone towards the centre of the
 *   screen, the drag switches to "pan" mode: vertical movement then scrolls
 *   the list naturally 1:1 under the finger (swipe down = content follows
 *   the finger down), exactly as if the list itself were being scrolled.
 *   Returning the pointer to the rail zone switches back to fast mode.
 *   Both switches re-anchor at the current position, so neither jumps.
 */

export type FastScrollMode = 'fast' | 'pan';

/** Pointer distance from the right edge where fast mode hands over to pan. */
export const FAST_SCROLL_PAN_ENTER_FROM_RIGHT = 150;
/** Pointer distance from the right edge where pan mode hands back to fast. */
export const FAST_SCROLL_PAN_EXIT_FROM_RIGHT = 110;

export function clampFastScrollProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Scroll progress (0..1) for a content offset. */
export function fastScrollProgressFromOffset(
  offset: number,
  contentHeight: number,
  viewportHeight: number,
): number {
  return clampFastScrollProgress(offset / Math.max(1, contentHeight - viewportHeight));
}

/** Thumb length for the rail: proportional to the visible fraction, floored. */
export function fastScrollThumbSpan(
  trackHeight: number,
  contentHeight: number,
  viewportHeight: number,
  minimum = 56,
): number {
  if (trackHeight <= 0 || contentHeight <= 0 || viewportHeight <= 0) return minimum;
  return Math.min(trackHeight, Math.max(minimum, (viewportHeight / contentHeight) * trackHeight));
}

/**
 * Fast-mode drag: progress follows the finger delta 1:1 from the grab anchor.
 * `dy` is finger travel since the anchor (positive = downwards = towards the
 * end of the list). Absolute finger position is never consulted, so leaving
 * the rail cannot snap the thumb anywhere.
 */
export function fastScrollProgressFromDelta(
  anchorProgress: number,
  dy: number,
  thumbTravel: number,
): number {
  if (!Number.isFinite(dy) || thumbTravel <= 0) return clampFastScrollProgress(anchorProgress);
  return clampFastScrollProgress(anchorProgress + dy / thumbTravel);
}

/**
 * Pan-mode drag: the content offset follows the finger 1:1, exactly like a
 * native list scroll (finger down → content moves down → offset decreases).
 */
export function fastScrollPanOffset(anchorOffset: number, dy: number, maxOffset: number): number {
  if (!Number.isFinite(dy) || maxOffset <= 0) return Math.max(0, anchorOffset);
  return Math.min(maxOffset, Math.max(0, anchorOffset - dy));
}

/**
 * Decide which drag mode a pointer belongs to, based on its distance from
 * the right (rail) edge. Hysteresis between enter/exit thresholds prevents
 * flickering when the finger hovers near the boundary.
 */
export function fastScrollModeForPointer(
  moveX: number,
  windowWidth: number,
  currentMode: FastScrollMode,
): FastScrollMode {
  if (!Number.isFinite(moveX) || !Number.isFinite(windowWidth) || windowWidth <= 0) return currentMode;
  if (currentMode === 'fast') {
    return moveX < windowWidth - FAST_SCROLL_PAN_ENTER_FROM_RIGHT ? 'pan' : 'fast';
  }
  return moveX > windowWidth - FAST_SCROLL_PAN_EXIT_FROM_RIGHT ? 'fast' : 'pan';
}

/**
 * Which mode a touchDOWN starts in: 'fast' when it lands on the thumb (plus
 * slop), otherwise 'pan' (locked natural scrolling for that drag).
 */
export function fastScrollGrabMode(
  locationY: number,
  thumbTop: number,
  thumbHeight: number,
  slop = 14,
): FastScrollMode {
  return locationY >= thumbTop - slop && locationY <= thumbTop + thumbHeight + slop ? 'fast' : 'pan';
}

/** Index of the item nearest to a progress value (for the month bubble). */
export function fastScrollItemIndex(progress: number, itemCount: number): number {
  if (itemCount <= 0) return -1;
  return Math.min(itemCount - 1, Math.round(clampFastScrollProgress(progress) * (itemCount - 1)));
}
