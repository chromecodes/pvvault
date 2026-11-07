/*
 * eslint-disable react-hooks/refs -- refs here are only touched inside gesture
 * callbacks and event handlers, never during render; the compiler lint cannot
 * see the call context through the gesture-builder chain.
 */
/* eslint-disable react-hooks/refs */
import { useCallback, useRef } from 'react';
import {
  Gesture,
  type GestureUpdateEvent,
  type PanGestureHandlerEventPayload,
} from 'react-native-gesture-handler';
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
  /** screen Y below which edge auto-scroll scrolls up */
  edgeTopY: number;
  /** screen Y above which edge auto-scroll scrolls down */
  edgeBottomY: number;
  setScrollEnabled: (v: boolean) => void;
  /** long-press on an item: arm the drag at this index */
  onArm: (index: number, mode: 'add' | 'remove') => void;
  /** finger covered an index range — apply the anchor's mode */
  onRange: (from: number, to: number, mode: 'add' | 'remove') => void;
  /** drag ended (re-enable scrolling) */
  onEnd: () => void;
  /** scroll the list by dy (edge auto-scroll) */
  edgeScroll: (dy: number) => void;
}

/**
 * PC-style drag selection for uniform grids:
 * long-press an item → keep the finger down → slide across cells → every cell
 * in the covered range is selected (or deselected if the anchor was selected).
 */
export function useDragSelection(p: DragSelectionParams) {
  const armed = useRef(false);
  const activated = useRef(false);
  const anchor = useRef(0);
  const mode = useRef<'add' | 'remove'>('add');
  const lastHover = useRef(-1);
  const anchorContent = useRef({ x: 0, y: 0 });
  const scrollAtArm = useRef(0);

  const disarm = () => {
    armed.current = false;
    activated.current = false;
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
    .runOnJS(true)
    .manualActivation(true)
    .onTouchesMove((_e, sm) => {
      if (armed.current && !activated.current) sm.activate();
    })
    .onUpdate(
      (e: GestureUpdateEvent<PanGestureHandlerEventPayload>) => {
      if (!armed.current) return;
      const contentX = anchorContent.current.x + e.translationX;
      const contentY =
        anchorContent.current.y + e.translationY +
        (scrollAtArm.current - p.scrollYRef.current);
      const col = Math.floor(contentX / p.slotW);
      const row = Math.floor(contentY / p.slotH);
      if (row < 0 || col < 0 || col >= p.columns) return;
      const count = p.itemsRef.current?.length ?? 0;
      const idx = Math.min(count - 1, row * p.columns + col);
      if (idx === lastHover.current || idx < 0) return;
      lastHover.current = idx;
      applyTo(idx);
      // edge auto-scroll (applies while the finger moves near the edges)
      if (e.absoluteY < p.edgeTopY) p.edgeScroll(-16);
      else if (e.absoluteY > p.edgeBottomY) p.edgeScroll(16);
    })
    .onEnd(() => disarm())
    .onFinalize(() => disarm());

  /** Call from the item's onLongPress: arms the drag at this item's slot. */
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
      activated.current = false;
      p.setScrollEnabled(false);
    },
    [p]
  );

  return { pan, arm };
}
