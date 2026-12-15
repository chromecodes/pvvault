/**
 * Pure geometry math for the gallery fast scroller.
 *
 * Interaction model:
 *
 * - Holding the scrollbar (anywhere on it, including the rail) enters fast
 *   mode immediately and stays there until the finger is released, wherever
 *   the finger moves — over the rail, off the strip, or in the centre of
 *   the screen. There is no mode hand-over mid-hold.
 * - Fast mode follows the finger's *delta* from the grab point
 *   (`anchorProgress + dy / thumbTravel`), never its absolute position, so
 *   the thumb can never snap to an end because the finger left the strip or
 *   crossed the track bounds; progress simply clamps at 0/1.
 * - Normal scrolling is done by dragging the list itself, outside the
 *   scrollbar strip.
 */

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
 * `dy` is total finger travel since the grab (positive = downwards = towards
 * the end of the list). Absolute finger position is never consulted, so the
 * finger may be anywhere on screen for the whole hold.
 */
export function fastScrollProgressFromDelta(
  anchorProgress: number,
  dy: number,
  thumbTravel: number,
): number {
  if (!Number.isFinite(dy) || thumbTravel <= 0) return clampFastScrollProgress(anchorProgress);
  return clampFastScrollProgress(anchorProgress + dy / thumbTravel);
}

/** Index of the item nearest to a progress value (for the month bubble). */
export function fastScrollItemIndex(progress: number, itemCount: number): number {
  if (itemCount <= 0) return -1;
  return Math.min(itemCount - 1, Math.round(clampFastScrollProgress(progress) * (itemCount - 1)));
}
