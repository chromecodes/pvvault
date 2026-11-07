/*
 * eslint-disable react-hooks/refs -- refs here are only touched inside gesture
 * callbacks and event handlers, never during render.
 */
/* eslint-disable react-hooks/refs */
import { useCallback, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import type { VaultItem } from '@/lib/types';

export interface DragSelectionParams {
  /** live rendered items (latest, read inside callbacks) */
  itemsRef: React.MutableRefObject<VaultItem[]>;
  columns: number;
  /** cell width, excluding cell padding */
  slotW: number;
  /** cell height, excluding cell padding */
  slotH: number;
  /** horizontal content padding of the list + cell padding */
  contentPaddingX: number;
  /** top content padding of the list + cell padding */
  contentPaddingTop: number;
  /** live scroll offset ref (updated from onScroll) */
  scrollYRef: React.MutableRefObject<number>;
  /** screen Y below which edge auto-scroll scrolls down */
  edgeTopY: number;
  edgeBottomY: number;
  setScrollEnabled: (v: boolean) => void;
  onArm: (index: number, mode: 'add' | 'remove') => void;
  /** finger covered an index range — apply the anchor's mode */
  onRange: (from: number, to: number, mode: 'add' | 'remove') => void;
  /** drag ended (re-enable scrolling) */
  onEnd: () => void;
  /** scroll the list by dy (edge auto-scroll) */
  edgeScroll: (dy: number) => void;
}

/**
 * PC-style drag selection for uniform grids.
 * Long-press arms the drag (scroll disabled); Pan tracks the finger and
 * selects every cell in the covered range. No manual activation needed —
 * the pan activates naturally since the scroll view is disabled when armed.
 */
export function useDragSelection(p: DragSelectionParams) {
  const armed = useRef(false);
  const anchor = useRef(0);
  const mode = useRef<'add' | 'remove'>('add');
  const lastHover = useRef(-1);
  const anchorContent = useRef({ x: 0, y: 0 });
  const scrollAtArm = useRef(0);

  const disarm = () => {
    armed.current = false;
    lastHover.current = -1;
    p.setScrollEnabled(true);
    p.onEnd();
  };

  const applyTo = (idx: number) => {
    const a = Math.min(anchor.current, idx);
    const b = Math.max(anchor.current, idx);
    p.onRange(a, b, mode.current);
  };

  const pan = Gesture.Pan()
    .minDistance(10)
    .onUpdate((e) => {
      if (!armed.current) return;
      const contentX = anchorContent.current.x + e.translationX;
      const contentY =
        anchorContent.current.y +
        e.translationY +
        (scrollAtArm.current - p.scrollYRef.current);
      const col = Math.floor(contentX / p.slotW);
      const row = Math.floor(contentY / p.slotH);
      if (row < 0 || col < 0 || col >= p.columns) return;
      const count = p.itemsRef.current?.length ?? 0;
      const idx = Math.min(count - 1, row * p.columns + col);
      if (idx === lastHover.current || idx < 0) return;
      lastHover.current = idx;
      applyTo(idx);
      if (e.absoluteY < p.edgeTopY) p.edgeScroll(-16);
      else if (e.absoluteY > p.edgeBottomY) p.edgeScroll(16);
    })
    .onEnd(() => disarm())
    .onFinalize(() => disarm());

  const arm = useCallback(
    (index: number, selectMode: 'add' | 'remove') => {
      anchor.current = index;
      mode.current = selectMode;
      lastHover.current = index;
      const row = Math.floor(index / p.columns);
      const col = index % p.columns;
      anchorContent.current = {
        x: p.contentPaddingX + col * p.slotW,
        y: p.contentPaddingTop + row * p.slotH,
      };
      scrollAtArm.current = p.scrollYRef.current;
      armed.current = true;
      p.setScrollEnabled(false);
    },
    [p]
  );

  return { pan, arm };
}
