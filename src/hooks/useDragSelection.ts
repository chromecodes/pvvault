import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type MutableRefObject,
} from 'react';
import { View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';

export interface GridDragSelectOptions {
  /**
   * Map a content-space point (already adjusted for the list's position on
   * screen and its scroll offset) to an item index, or -1. The screen supplies
   * this so the hook works for uniform grids *and* masonry.
   */
  resolveIndex: (contentX: number, contentY: number, headerHeight: number) => number;
  /** live vertical scroll offset (updated from onScroll) */
  scrollYRef: MutableRefObject<number>;
  /** long-press armed on `index`; return whether the drag adds or removes */
  onArm: (index: number) => 'add' | 'remove';
  /** finger covered the index range [a, b]; apply `mode` */
  onRange: (a: number, b: number, mode: 'add' | 'remove') => void;
  /** scroll the list by `dy` px (edge auto-scroll) */
  onScrollBy: (dy: number) => void;
  edgeTop: number;
  edgeBottom: number;
}

/**
 * Hold-and-drag multi-select.
 *
 * A cell's long-press calls `begin(index)`. The move/release handlers live on
 * the **container around the list** — an ancestor of the touched cell — so React
 * Native's responder system can hand the ongoing touch to it
 * (`onMoveShouldSetResponderCapture`). A sibling overlay could never do this:
 * negotiation only walks the touched view's ancestor chain.
 *
 * Spread `wrapperProps` onto the container View (with `ref={wrapRef}`), put
 * `headerProps` on the View wrapping the list header, and call
 * `endUnlessCaptured()` from each cell's `onPressOut` so a long-press released
 * without moving still cleans up.
 */
export function useGridDragSelect(o: GridDragSelectOptions) {
  const [active, setActive] = useState(false);
  const oRef = useRef(o);
  useEffect(() => {
    oRef.current = o;
  });

  const wrapRef = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const headerH = useRef(0);
  const anchor = useRef(-1);
  const mode = useRef<'add' | 'remove'>('add');
  const last = useRef(-1);
  const captured = useRef(false);
  const activeRef = useRef(false);

  const measure = useCallback(() => {
    wrapRef.current?.measureInWindow((x, y) => {
      origin.current = { x, y };
    });
  }, []);

  const indexAt = useCallback((pageX: number, pageY: number): number => {
    const opts = oRef.current;
    const contentX = pageX - origin.current.x;
    const contentY = pageY - origin.current.y + opts.scrollYRef.current - headerH.current;
    return opts.resolveIndex(contentX, contentY, headerH.current);
  }, []);

  const begin = useCallback(
    (index: number) => {
      measure();
      mode.current = oRef.current.onArm(index);
      anchor.current = index;
      last.current = index;
      captured.current = false;
      activeRef.current = true;
      setActive(true);
    },
    [measure]
  );

  const end = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    captured.current = false;
    anchor.current = -1;
    last.current = -1;
    setActive(false);
  }, []);

  /** Called from a cell's onPressOut: cleans up a drag that never captured. */
  const endUnlessCaptured = useCallback(() => {
    if (!captured.current) end();
  }, [end]);

  const onMove = (e: GestureResponderEvent) => {
    if (!activeRef.current) return;
    const opts = oRef.current;
    const { pageX, pageY } = e.nativeEvent;
    if (pageY < opts.edgeTop) opts.onScrollBy(-18);
    else if (pageY > opts.edgeBottom) opts.onScrollBy(18);
    const idx = indexAt(pageX, pageY);
    if (idx < 0 || idx === last.current) return;
    last.current = idx;
    const a = Math.min(anchor.current, idx);
    const b = Math.max(anchor.current, idx);
    opts.onRange(a, b, mode.current);
  };

  // `onTouch*` bubble from the touched cell up to this container, so they're a
  // reliable fallback when the native scroll view's responder handling gets in
  // the way of a mid-gesture responder transfer.
  const wrapperProps = {
    collapsable: false,
    onLayout: () => measure(),
    onStartShouldSetResponderCapture: () => activeRef.current,
    onMoveShouldSetResponderCapture: () => {
      if (!activeRef.current) return false;
      captured.current = true;
      return true;
    },
    onResponderMove: onMove,
    onResponderRelease: end,
    onResponderTerminate: end,
    onResponderTerminationRequest: () => false,
    onTouchMove: onMove,
    onTouchEnd: end,
    onTouchCancel: end,
  };

  const headerProps = {
    onLayout: (e: LayoutChangeEvent) => {
      headerH.current = e.nativeEvent.layout.height;
    },
  };

  return { active, begin, end, endUnlessCaptured, wrapRef, wrapperProps, headerProps };
}
