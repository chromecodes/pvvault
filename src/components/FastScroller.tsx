import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Animated, PanResponder, Text, View, type AccessibilityActionEvent, type NativeScrollEvent } from 'react-native';
import { colors, radius, createThemedStyles } from '@/lib/theme';
import {
  fastScrollDragProgress,
  fastScrollItemIndex,
  fastScrollProgress,
  fastScrollThumbSpan,
} from '@/lib/fast-scroll';

export interface FastScrollerHandle {
  onScrollEvent: (event: NativeScrollEvent) => void;
  onContentSizeChange: (height: number) => void;
  onViewportLayout: (height: number) => void;
}

interface ItemLike { date_taken: number | null; date_added: number }
interface Scrollable { scrollToOffset(params: { offset: number; animated?: boolean }): void }
interface FastScrollerProps {
  scrollRef: React.RefObject<Scrollable | null>;
  items: ItemLike[];
  minCount?: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthLabel(timestamp: number | null | undefined): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** Touch strip width — wide enough to grab without aiming. */
const TRACK_WIDTH = 44;
/** Shortest thumb — keeps a huge gallery's thumb physically grabbable. */
const MIN_THUMB = 56;
/** Extra slop around the thumb that grabs it instantly instead of waiting for a drag. */
const GRAB_SLOP = 10;
/** Vertical travel before a touch on the rail is treated as a drag. */
const DRAG_THRESHOLD = 4;

/**
 * Fast scrollbar for large FlashList galleries: a persistent rail plus a wide,
 * finger-friendly thumb pinned to the right edge.
 *
 * Interaction model:
 * - touching the thumb grabs it and tracks the finger 1:1 (no jump);
 * - dragging anywhere on the rail jumps to the finger and then tracks it;
 * - tapping the rail (or an image behind it) is left to the list, so the strip
 *   never steals a tap;
 * - scroll offsets are coalesced to one per animation frame so a long drag
 *   stays smooth instead of flooding FlashList with scroll requests.
 */
export const FastScroller = forwardRef<FastScrollerHandle, FastScrollerProps>(
  function FastScroller({ scrollRef, items, minCount = 30 }, ref) {
    const metrics = useRef({ track: 0, content: 0, viewport: 0, thumb: MIN_THUMB });
    const [geometry, setGeometry] = useState({ track: 0, thumb: MIN_THUMB, scrollable: false });
    const progress = useRef(new Animated.Value(0)).current;
    const progressRef = useRef(0);
    const grabOffset = useRef(MIN_THUMB / 2);
    const dragging = useRef(false);
    const [active, setActive] = useState(false);
    const [bubble, setBubble] = useState('');
    const [percent, setPercent] = useState(0);

    // Scroll requests are coalesced to one per frame; a drag fires dozens of
    // touch moves per frame on some devices, and every scrollToOffset forces a
    // FlashList relayout.
    const pendingOffset = useRef<number | null>(null);
    const frame = useRef<number | null>(null);

    const flushScroll = useCallback(() => {
      frame.current = null;
      const offset = pendingOffset.current;
      pendingOffset.current = null;
      if (offset == null) return;
      scrollRef.current?.scrollToOffset({ offset, animated: false });
    }, [scrollRef]);

    const queueScroll = useCallback((offset: number) => {
      pendingOffset.current = offset;
      if (frame.current == null) frame.current = requestAnimationFrame(flushScroll);
    }, [flushScroll]);

    useEffect(() => () => {
      if (frame.current != null) cancelAnimationFrame(frame.current);
      frame.current = null;
    }, []);

    const refreshGeometry = useCallback(() => {
      const current = metrics.current;
      const thumb = fastScrollThumbSpan(current.track, current.content, current.viewport, MIN_THUMB);
      current.thumb = thumb;
      const next = {
        track: current.track,
        thumb,
        scrollable: current.track > 0 && current.content > current.viewport + 1,
      };
      setGeometry((previous) => (
        previous.track === next.track && previous.thumb === next.thumb && previous.scrollable === next.scrollable
          ? previous
          : next
      ));
    }, []);

    const applyProgress = useCallback((value: number, fromDrag: boolean) => {
      const clamped = Math.min(1, Math.max(0, value));
      progressRef.current = clamped;
      progress.setValue(clamped);
      // Coarse readout: the accessibility value and the bubble top do not need
      // sub-percent precision, and re-rendering on every scroll frame is what
      // made the old thumb stutter.
      const nextPercent = Math.round(clamped * 100);
      setPercent((previous) => (
        previous === nextPercent
        || Math.abs(previous - nextPercent) >= 5
        || nextPercent === 0
        || nextPercent === 100
          ? nextPercent
          : previous
      ));
      if (fromDrag) {
        const travel = Math.max(0, metrics.current.content - metrics.current.viewport);
        queueScroll(clamped * travel);
        if (items.length > 0) {
          const index = fastScrollItemIndex(clamped, items.length);
          setBubble(monthLabel(items[index]?.date_taken ?? items[index]?.date_added));
        }
      }
    }, [items, progress, queueScroll]);

    const applyProgressRef = useRef(applyProgress);
    useEffect(() => { applyProgressRef.current = applyProgress; }, [applyProgress]);

    const pan = useRef(PanResponder.create({
      onStartShouldSetPanResponderCapture: (event) => {
        const { track, thumb } = metrics.current;
        const travel = Math.max(0, track - thumb);
        const thumbTop = progressRef.current * travel;
        const y = event.nativeEvent.locationY;
        return y >= thumbTop - GRAB_SLOP && y <= thumbTop + thumb + GRAB_SLOP;
      },
      onMoveShouldSetPanResponderCapture: (_event, gesture) => (
        Math.abs(gesture.dy) > DRAG_THRESHOLD && Math.abs(gesture.dy) > Math.abs(gesture.dx)
      ),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const { track, thumb } = metrics.current;
        const travel = Math.max(0, track - thumb);
        const thumbTop = progressRef.current * travel;
        const y = event.nativeEvent.locationY;
        // Keep the grabbed point under the finger so the thumb never jumps.
        grabOffset.current = Math.min(thumb, Math.max(0, y - thumbTop));
        dragging.current = true;
        setActive(true);
        applyProgressRef.current(
          fastScrollDragProgress(y, track, thumb, grabOffset.current),
          true
        );
      },
      onPanResponderMove: (event) => {
        const { track, thumb } = metrics.current;
        applyProgressRef.current(
          fastScrollDragProgress(event.nativeEvent.locationY, track, thumb, grabOffset.current),
          true
        );
      },
      onPanResponderRelease: () => { dragging.current = false; setActive(false); },
      onPanResponderTerminate: () => { dragging.current = false; setActive(false); },
    })).current;

    useImperativeHandle(ref, () => ({
      onScrollEvent: (event) => {
        metrics.current.content = event.contentSize.height;
        metrics.current.viewport = event.layoutMeasurement.height;
        refreshGeometry();
        if (!dragging.current) {
          applyProgress(fastScrollProgress(
            event.contentOffset.y,
            event.contentSize.height,
            event.layoutMeasurement.height
          ), false);
        }
      },
      onContentSizeChange: (height) => {
        metrics.current.content = height;
        refreshGeometry();
      },
      onViewportLayout: (height) => {
        metrics.current.viewport = height;
        // Bootstrap the otherwise-hidden track: its own onLayout cannot run
        // until scrollable=true, so waiting only for that measurement deadlocks
        // the custom scroller at track=0 forever.
        metrics.current.track = height;
        refreshGeometry();
      },
    }), [applyProgress, refreshGeometry]);

    if (items.length < minCount || !geometry.scrollable) return null;

    const travel = Math.max(0, geometry.track - geometry.thumb);
    const bubbleTop = Math.max(0, Math.min(
      geometry.track - 34,
      (percent / 100) * travel + geometry.thumb / 2 - 17
    ));
    const onAccessibilityAction = (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'increment') applyProgress(progressRef.current + 0.05, true);
      if (event.nativeEvent.actionName === 'decrement') applyProgress(progressRef.current - 0.05, true);
    };

    return (
      <View
        {...pan.panHandlers}
        collapsable={false}
        accessibilityRole="adjustable"
        accessibilityLabel="Fast scroll gallery"
        accessibilityHint="Drag to move quickly through the gallery"
        accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}%` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={onAccessibilityAction}
        onLayout={(event) => {
          metrics.current.track = event.nativeEvent.layout.height;
          refreshGeometry();
        }}
        style={styles.track}
      >
        <View pointerEvents="none" style={[styles.rail, active && styles.railActive]} />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            active && styles.thumbActive,
            {
              height: geometry.thumb,
              transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }) }],
            },
          ]}
        />
        {active ? (
          <View style={[styles.bubble, { top: bubbleTop }]} pointerEvents="none">
            <Text style={styles.bubbleText}>{bubble || '· · ·'}</Text>
          </View>
        ) : null}
      </View>
    );
  }
);

const styles = createThemedStyles({
  track: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: TRACK_WIDTH,
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    zIndex: 20,
    elevation: 20,
  },
  rail: { position: 'absolute', top: 0, bottom: 0, right: 10, width: 4, borderRadius: 2, backgroundColor: colors.line, opacity: 0.8 },
  railActive: { opacity: 1, backgroundColor: colors.textFaint },
  thumb: { width: 8, marginRight: 8, borderRadius: 4, backgroundColor: colors.textMuted, opacity: 0.85 },
  thumbActive: { width: 12, marginRight: 6, borderRadius: 6, backgroundColor: colors.accent, opacity: 1 },
  bubble: { position: 'absolute', right: 48, backgroundColor: colors.surfaceElevated, borderColor: colors.line, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 7 },
  bubbleText: { color: colors.text, fontSize: 14, fontWeight: '700' },
});
