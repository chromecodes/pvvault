export function clampFastScrollProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function fastScrollProgress(offset: number, contentHeight: number, viewportHeight: number): number {
  return clampFastScrollProgress(offset / Math.max(1, contentHeight - viewportHeight));
}

export function fastScrollThumbSpan(
  trackHeight: number,
  contentHeight: number,
  viewportHeight: number,
  minimum = 56
): number {
  if (trackHeight <= 0 || contentHeight <= 0 || viewportHeight <= 0) return minimum;
  return Math.min(trackHeight, Math.max(minimum, (viewportHeight / contentHeight) * trackHeight));
}

/**
 * Map a touch to thumb travel, including exact start/end positions.
 * `grabOffset` is the distance from the thumb's top edge to the grabbed point,
 * so a thumb grabbed mid-body keeps tracking the finger instead of jumping.
 */
export function fastScrollDragProgress(
  locationY: number,
  trackHeight: number,
  thumbHeight: number,
  grabOffset = thumbHeight / 2
): number {
  return clampFastScrollProgress((locationY - grabOffset) / Math.max(1, trackHeight - thumbHeight));
}

export function fastScrollItemIndex(progress: number, itemCount: number): number {
  if (itemCount <= 0) return -1;
  return Math.min(itemCount - 1, Math.round(clampFastScrollProgress(progress) * (itemCount - 1)));
}
