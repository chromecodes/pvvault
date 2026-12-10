import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { Animated, PanResponder, Text, View, type NativeScrollEvent } from 'react-native';
import { colors, radius, createThemedStyles } from '@/lib/theme';

/**
 * Scrollbar extender for long galleries: a wide, finger-friendly drag handle
 * pinned to the right edge over the list. Dragging jumps proportionally
 * through the list (a native scrollbar thumb on a 5k-image grid is a few
 * pixels tall — this stays grabbable), showing a bubble with the approximate
 * month of the content at the drag position.
 *
 * The parent forwards its FlashList `onScroll` events via the imperative
 * handle so the thumb tracks the list position without extra subscriptions.
 */

export interface FastScrollerHandle {
  /** Feed the list's NativeScrollEvent so the thumb follows the scroll. */
  onScrollEvent: (e: NativeScrollEvent) => void;
}

interface ItemLike {
  date_taken: number | null;
  date_added: number;
}

/** Minimal structural view of the list ref — keeps FastScroller generic-agnostic. */
interface Scrollable {
  scrollToOffset(params: { offset: number; animated?: boolean }): void;
}

interface FastScrollerProps {
  scrollRef: React.RefObject<Scrollable | null>;
  /** Visible list (post-filter) — used for the date bubble estimate. */
  items: ItemLike[];
  /** Hide the handle for short lists. */
  minCount?: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthLabel(ts: number | null | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export const FastScroller = forwardRef<FastScrollerHandle, FastScrollerProps>(
  function FastScroller({ scrollRef, items, minCount = 30 }, ref) {
    const trackH = useRef(0);
    const contentH = useRef(0);
    const viewportH = useRef(0);
    const dragging = useRef(false);

    const progress = useRef(new Animated.Value(0)).current;
    const [active, setActive] = useState(false); // dragging
    const [bubble, setBubble] = useState('');

    const maxScroll = () => Math.max(1, contentH.current - viewportH.current);
    const thumbSpan = () =>
      contentH.current > 0
        ? Math.min(trackH.current, Math.max(44, (viewportH.current / contentH.current) * trackH.current))
        : 44;

    const applyProgress = useCallback(
      (p: number, fromDrag: boolean) => {
        const clamped = Math.min(1, Math.max(0, p));
        progress.setValue(clamped);
        if (fromDrag && scrollRef.current) {
          scrollRef.current.scrollToOffset({
            offset: clamped * maxScroll(),
            animated: false,
          });
        }
        if (fromDrag && items.length > 0) {
          const idx = Math.min(items.length - 1, Math.round(clamped * (items.length - 1)));
          setBubble(monthLabel(items[idx]?.date_taken ?? items[idx]?.date_added));
        }
      },
      [items, progress, scrollRef]
    );

    const pan = useRef(
      PanResponder.create({
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderGrant: (e) => {
          dragging.current = true;
          setActive(true);
          applyProgress(e.nativeEvent.locationY / Math.max(1, trackH.current), true);
        },
        onPanResponderMove: (e) => {
          applyProgress(e.nativeEvent.locationY / Math.max(1, trackH.current), true);
        },
        onPanResponderRelease: () => {
          dragging.current = false;
          setActive(false);
        },
        onPanResponderTerminate: () => {
          dragging.current = false;
          setActive(false);
        },
      })
    ).current;

    useImperativeHandle(
      ref,
      () => ({
        onScrollEvent: (e) => {
          contentH.current = e.contentSize.height;
          viewportH.current = e.layoutMeasurement.height;
          if (!dragging.current && trackH.current > 0) {
            applyProgress(e.contentOffset.y / maxScroll(), false);
          }
        },
      }),
      [applyProgress]
    );

    if (items.length < minCount) return null;

    const thumbH = thumbSpan();

    return (
      <View {...pan.panHandlers} onLayout={(e) => (trackH.current = e.nativeEvent.layout.height)} style={styles.track}>
        {/* wide hit area with a slim visual thumb */}
        <Animated.View
          style={[
            styles.thumb,
            active && styles.thumbActive,
            {
              height: thumbH,
              transform: [
                {
                  translateY: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, Math.max(0, trackH.current - thumbH)],
                  }),
                },
              ],
            },
          ]}
        />
        {active ? (
          <View style={[styles.bubble, styles.bubblePos]}>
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
    width: 26,
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
  },
  thumb: {
    width: 5,
    marginRight: 4,
    borderRadius: 3,
    backgroundColor: colors.line,
  },
  thumbActive: {
    width: 7,
    marginRight: 3,
    backgroundColor: colors.accent,
  },
  bubble: {
    position: 'absolute',
    right: 34,
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bubblePos: {
    top: '50%',
    marginTop: -16,
  },
  bubbleText: { color: colors.text, fontSize: 13, fontWeight: '700' },
});
