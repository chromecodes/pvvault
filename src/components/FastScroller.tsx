import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder, Text, View, type AccessibilityActionEvent, type NativeScrollEvent } from 'react-native';
import { colors, createThemedStyles } from '@/lib/theme';
import {
  clampFastScrollProgress,
  fastScrollGrabMode,
  fastScrollItemIndex,
  fastScrollModeForPointer,
  fastScrollPanOffset,
  fastScrollProgressFromDelta,
  fastScrollProgressFromOffset,
  fastScrollThumbSpan,
  type FastScrollMode,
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

/** Width of the always-visible rail strip pinned to the right edge. */
const TRACK_WIDTH = 44;
/** Shortest thumb — keeps a huge gallery's thumb physically grabbable. */
const MIN_THUMB = 56;
/** Extra hit slop above/below the thumb that still counts as grabbing it. */
const GRAB_SLOP = 14;
/** Fixed bubble height; the thumb is always at least this tall, so a
 *  thumb-centre-aligned bubble never overflows the track. */
const BUBBLE_HEIGHT = 36;

/**
 * Fast scrollbar for large FlashList galleries (rebuilt from scratch).
 *
 * - A touch that lands on the thumb (plus a small slop) starts a fast drag;
 *   a touch on the rail outside the thumb starts a locked natural-pan drag
 *   (the strip is an overlay sibling the list cannot receive touches through).
 * - A captured drag tracks the finger's delta from the grab point, so the
 *   pointer may wander anywhere on screen without the thumb snapping.
 * - Sliding the pointer from the rail towards the centre switches the drag
 *   to natural pan scrolling (1:1 under the finger); sliding back to the
 *   rail switches back to fast mode. Switches re-anchor, never jump.
 * - The month bubble is a horizontal pill rendered beside the thumb in the
 *   full-width overlay, so its text can never be squeezed vertical.
 * - Scroll requests are coalesced to one per animation frame.
 */
export const FastScroller = forwardRef<FastScrollerHandle, FastScrollerProps>(
  function FastScroller({ scrollRef, items, minCount = 30 }, ref) {
    const metrics = useRef({ track: 0, content: 0, viewport: 0, thumb: MIN_THUMB });
    const [geometry, setGeometry] = useState({ track: 0, thumb: MIN_THUMB, scrollable: false });
    const progress = useRef(new Animated.Value(0)).current;
    const progressRef = useRef(0);
    const offsetRef = useRef(0);
    const widthRef = useRef(Dimensions.get('window').width);
    const dragging = useRef(false);
    const activeRef = useRef(false);
    const panLocked = useRef(false);
    const modeRef = useRef<FastScrollMode>('fast');
    const anchor = useRef({ progress: 0, offset: 0, dy: 0 });
    const [active, setActive] = useState(false);
    const [mode, setMode] = useState<FastScrollMode>('fast');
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

    const applyProgress = useCallback((value: number, fromDrag: boolean, scrollOffset?: number) => {
      const clamped = clampFastScrollProgress(value);
      const offset = scrollOffset ?? clamped * maxOffset();
      progressRef.current = clamped;
      offsetRef.current = offset;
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
      queueScroll(offset);
      if (fromDrag && items.length > 0) {
        const index = fastScrollItemIndex(clamped, items.length);
        const label = monthLabel(items[index]?.date_taken ?? items[index]?.date_added);
        setBubble((previous) => (previous === label ? previous : label));
      }
    }, [items, maxOffset, progress, queueScroll]);

    const applyProgressRef = useRef(applyProgress);
    useEffect(() => { applyProgressRef.current = applyProgress; }, [applyProgress]);

    const pan = useRef(PanResponder.create({
      // The strip is a sibling overlay above the list, so touches on it can
      // never fall through to the list. Capture them all, but the MODE is
      // decided by where the touch lands (see onPanResponderGrant): on the
      // thumb = fast drag, anywhere else on the strip = locked natural pan.
      // Neither mode ever maps absolute position or jumps.
      onStartShouldSetPanResponderCapture: () => {
        const { track, content, viewport } = metrics.current;
        return track > 0 && content > viewport + 1;
      },
      onMoveShouldSetPanResponderCapture: () => false,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const { track, thumb } = metrics.current;
        const thumbTop = progressRef.current * Math.max(0, track - thumb);
        const startMode = fastScrollGrabMode(event.nativeEvent.locationY, thumbTop, thumb, GRAB_SLOP);
        anchor.current = { progress: progressRef.current, offset: offsetRef.current, dy: 0 };
        panLocked.current = startMode === 'pan';
        modeRef.current = startMode;
        setMode(startMode);
        dragging.current = true;
        // A thumb grab activates immediately; a rail pan activates once the
        // finger actually travels, so a tap on the strip shows nothing.
        activeRef.current = startMode === 'fast';
        setActive(activeRef.current);
      },
      onPanResponderMove: (_event, gesture) => {
        const { track, thumb, content, viewport } = metrics.current;
        const travel = Math.max(0, track - thumb);
        if (!activeRef.current && Math.abs(gesture.dy) > 10) {
          activeRef.current = true;
          setActive(true);
        }
        const nextMode = panLocked.current
          ? 'pan'
          : fastScrollModeForPointer(gesture.moveX, widthRef.current, modeRef.current);
        if (nextMode !== modeRef.current) {
          // Re-anchor at the current spot so the mode switch never jumps.
          anchor.current = { progress: progressRef.current, offset: offsetRef.current, dy: gesture.dy };
          modeRef.current = nextMode;
          setMode(nextMode);
        }
        const dyDelta = gesture.dy - anchor.current.dy;
        if (modeRef.current === 'fast') {
          applyProgressRef.current(
            fastScrollProgressFromDelta(anchor.current.progress, dyDelta, travel),
            true,
          );
        } else {
          const offset = fastScrollPanOffset(anchor.current.offset, dyDelta, maxOffset());
          applyProgressRef.current(
            fastScrollProgressFromOffset(offset, content, viewport),
            true,
            offset,
          );
        }
      },
      onPanResponderRelease: () => {
        dragging.current = false;
        panLocked.current = false;
        activeRef.current = false;
        setActive(false);
        flushScroll();
      },
      onPanResponderTerminate: () => {
        dragging.current = false;
        panLocked.current = false;
        activeRef.current = false;
        setActive(false);
        flushScroll();
      },
    })).current;

    useImperativeHandle(ref, () => ({
      onScrollEvent: (event) => {
        metrics.current.content = event.contentSize.height;
        metrics.current.viewport = event.layoutMeasurement.height;
        offsetRef.current = event.contentOffset.y;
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
          widthRef.current = event.nativeEvent.layout.width;
          metrics.current.track = event.nativeEvent.layout.height;
          refreshGeometry();
        }}
      >
        <View
          {...pan.panHandlers}
          collapsable={false}
          accessibilityRole="adjustable"
          accessibilityLabel="Fast scroll gallery"
          accessibilityHint="Drag the thumb to move quickly through the gallery, or drag it towards the centre to scroll naturally"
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
              active && (mode === 'fast' ? styles.thumbFast : styles.thumbPan),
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
  thumbFast: { width: 12, marginRight: 6, borderRadius: 6, backgroundColor: colors.accent, opacity: 1 },
  thumbPan: { width: 12, marginRight: 6, borderRadius: 6, backgroundColor: colors.text, opacity: 1 },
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
