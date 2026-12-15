import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Animated, PanResponder, Text, View, type AccessibilityActionEvent, type NativeScrollEvent } from 'react-native';
import { colors, createThemedStyles } from '@/lib/theme';
import {
  clampFastScrollProgress,
  fastScrollItemIndex,
  fastScrollProgressFromDelta,
  fastScrollProgressFromOffset,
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

/** Width of the scrollbar strip pinned to the right edge. */
const TRACK_WIDTH = 44;
/** Shortest thumb — keeps a huge gallery's thumb physically grabbable. */
const MIN_THUMB = 56;
/** Fixed bubble height; the thumb is always at least this tall, so a
 *  thumb-centre-aligned bubble never overflows the track. */
const BUBBLE_HEIGHT = 36;

/**
 * Fast scrollbar for large FlashList galleries.
 *
 * One mode, no hand-over: holding anywhere on the scrollbar enters fast mode
 * and stays there until release, wherever the finger moves — rail, off the
 * strip, or screen centre. The thumb tracks the finger's delta from the
 * grab point (never absolute position), so it cannot snap to either end.
 * Normal scrolling is done by dragging the list itself, off the strip.
 *
 * The month bubble is a horizontal pill beside the thumb in the full-width
 * overlay. Scroll requests are coalesced to one per animation frame.
 */
export const FastScroller = forwardRef<FastScrollerHandle, FastScrollerProps>(
  function FastScroller({ scrollRef, items, minCount = 30 }, ref) {
    const metrics = useRef({ track: 0, content: 0, viewport: 0, thumb: MIN_THUMB });
    const [geometry, setGeometry] = useState({ track: 0, thumb: MIN_THUMB, scrollable: false });
    const progress = useRef(new Animated.Value(0)).current;
    const progressRef = useRef(0);
    const anchorProgress = useRef(0);
    const dragging = useRef(false);
    const [active, setActive] = useState(false);
    const [bubble, setBubble] = useState('');
    const [percent, setPercent] = useState(0);

    const pendingOffset = useRef<number | null>(null);
    const frame = useRef<number | null>(null);

    const maxOffset = useCallback(() => (
      Math.max(0, metrics.current.content - metrics.current.viewport)
    ), []);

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
      const clamped = clampFastScrollProgress(value);
      progressRef.current = clamped;
      progress.setValue(clamped);
      // Coarse readout for the accessibility value; updating it every frame
      // is what made the old thumb stutter.
      const nextPercent = Math.round(clamped * 100);
      setPercent((previous) => (
        previous === nextPercent
        || Math.abs(previous - nextPercent) >= 5
        || nextPercent === 0
        || nextPercent === 100
          ? nextPercent
          : previous
      ));
      // Only a scrollbar hold may write scroll offsets. Echoing the offset
      // back on every native scroll event pulled the list to a frame-old
      // position each frame and cancelled normal scrolling (a 400px slow
      // swipe moved the list ~54px in device QA).
      if (!fromDrag) return;
      queueScroll(clamped * maxOffset());
      if (items.length > 0) {
        const index = fastScrollItemIndex(clamped, items.length);
        const label = monthLabel(items[index]?.date_taken ?? items[index]?.date_added);
        setBubble((previous) => (previous === label ? previous : label));
      }
    }, [items, maxOffset, progress, queueScroll]);

    const applyProgressRef = useRef(applyProgress);
    useEffect(() => { applyProgressRef.current = applyProgress; }, [applyProgress]);

    const pan = useRef(PanResponder.create({
      // The strip is a sibling overlay above the list, so touches on it can
      // never fall through to the list. Capture any hold on it; the hold is
      // fast mode until release, with no other mode.
      onStartShouldSetPanResponderCapture: () => {
        const { track, content, viewport } = metrics.current;
        return track > 0 && content > viewport + 1;
      },
      onMoveShouldSetPanResponderCapture: () => false,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        anchorProgress.current = progressRef.current;
        dragging.current = true;
        setActive(true);
      },
      onPanResponderMove: (_event, gesture) => {
        const { track, thumb } = metrics.current;
        const travel = Math.max(0, track - thumb);
        // Delta from the grab point only — finger position never matters, so
        // the hold fast-scrolls identically anywhere on screen.
        applyProgressRef.current(
          fastScrollProgressFromDelta(anchorProgress.current, gesture.dy, travel),
          true,
        );
      },
      onPanResponderRelease: () => {
        dragging.current = false;
        setActive(false);
        flushScroll();
      },
      onPanResponderTerminate: () => {
        dragging.current = false;
        setActive(false);
        flushScroll();
      },
    })).current;

    useImperativeHandle(ref, () => ({
      onScrollEvent: (event) => {
        metrics.current.content = event.contentSize.height;
        metrics.current.viewport = event.layoutMeasurement.height;
        refreshGeometry();
        if (!dragging.current) {
          applyProgress(fastScrollProgressFromOffset(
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
    const thumbCentreAt = (value: number) => value * travel + geometry.thumb / 2;
    const onAccessibilityAction = (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'increment') applyProgress(progressRef.current + 0.05, true);
      if (event.nativeEvent.actionName === 'decrement') applyProgress(progressRef.current - 0.05, true);
    };

    return (
      <View
        style={styles.root}
        pointerEvents="box-none"
        onLayout={(event) => {
          metrics.current.track = event.nativeEvent.layout.height;
          refreshGeometry();
        }}
      >
        <View
          {...pan.panHandlers}
          collapsable={false}
          accessibilityRole="adjustable"
          accessibilityLabel="Fast scroll gallery"
          accessibilityHint="Hold and drag anywhere to move quickly through the gallery"
          accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}%` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={onAccessibilityAction}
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
        </View>
        {active ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.bubble,
              {
                transform: [{
                  translateY: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [thumbCentreAt(0) - BUBBLE_HEIGHT / 2, thumbCentreAt(1) - BUBBLE_HEIGHT / 2],
                  }),
                }],
              },
            ]}
          >
            <Text style={styles.bubbleText} numberOfLines={1}>{bubble || '· · ·'}</Text>
            <View style={styles.bubbleCaret} />
          </Animated.View>
        ) : null}
      </View>
    );
  }
);

const styles = createThemedStyles({
  root: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 20,
    elevation: 20,
  },
  track: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: TRACK_WIDTH,
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
  },
  rail: { position: 'absolute', top: 0, bottom: 0, right: 10, width: 4, borderRadius: 2, backgroundColor: colors.line, opacity: 0.8 },
  railActive: { opacity: 1, backgroundColor: colors.textFaint },
  thumb: { width: 8, marginRight: 8, borderRadius: 4, backgroundColor: colors.textMuted, opacity: 0.85 },
  thumbActive: { width: 12, marginRight: 6, borderRadius: 6, backgroundColor: colors.accent, opacity: 1 },
  bubble: {
    position: 'absolute',
    top: 0,
    right: TRACK_WIDTH + 12,
    height: BUBBLE_HEIGHT,
    minWidth: 88,
    paddingHorizontal: 12,
    borderRadius: BUBBLE_HEIGHT / 2,
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.line,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleText: { color: colors.text, fontSize: 13, fontWeight: '600', letterSpacing: 0.2 },
  bubbleCaret: {
    position: 'absolute',
    right: -5,
    top: '50%',
    marginTop: -5,
    width: 10,
    height: 10,
    transform: [{ rotate: '45deg' }],
    backgroundColor: colors.surfaceElevated,
    borderTopWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.line,
  },
});
