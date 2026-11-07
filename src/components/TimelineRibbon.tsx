/*
 * eslint-disable react-hooks/refs, react-hooks/immutability -- this component
 * drives a gesture sortable: refs and shared values are mutated exclusively
 * inside worklet callbacks (gesture handlers / frame callback), never during
 * render. The compiler lint cannot see those call contexts through the
 * gesture-builder chain.
 */
/* eslint-disable react-hooks/refs, react-hooks/immutability */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { setStoryPins } from '@/lib/db';
import { useStoriesStore } from '@/lib/store';
import { colors, spacing } from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

const SLOT = 78; // thumb 72 + gap 6
const EDGE_ZONE = 72; // px from the visible edge where auto-scroll kicks in

interface Props {
  story: Story;
  currentIndex: number;
  onSeekIndex: (i: number) => void;
  onReorder: (items: VaultItem[]) => void;
}

/**
 * Timeline ribbon: every story image in order.
 * - tap a thumb: seek the video there
 * - hold + drag: reorder — fully worklet-driven (UI thread, no JS jank)
 * - edge hold: auto-scroll accelerates the longer you hold
 * - pin mode: taps toggle reference-frame markers
 */
export function TimelineRibbon({ story, currentIndex, onSeekIndex, onReorder }: Props) {
  const [order, setOrder] = useState(story.items); // committed order (render list)
  const [dragId, setDragId] = useState<string | null>(null);
  const [pinMode, setPinMode] = useState(false);
  const [curIdxMap, setCurIdxMap] = useState<Map<string, number>>(new Map());
  const [scrollEnabled, setScrollEnabled] = useState(true);

  const pinCount = story.pins.length;

  const origIdxById = useMemo(() => {
    const m = new Map<string, number>();
    order.forEach((it, i) => m.set(it.id, i));
    return m;
  }, [order]);

  const curOrderRef = useRef<VaultItem[]>([]);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();

  // ---- shared values (UI thread) ----
  const dragX = useSharedValue(0);
  const grabSV = useSharedValue(0);
  const curIdxSV = useSharedValue(0);
  const dragActiveSV = useSharedValue(0);
  const activatedSV = useSharedValue(0);
  const scrollXSV = useSharedValue(0);
  const ribbonWSV = useSharedValue(0);
  const lengthSV = useSharedValue(order.length);
  const edgeSinceSV = useSharedValue(-1);

  useEffect(() => {
    lengthSV.value = order.length;
  }, [order, lengthSV]);

  const scrollHandler = useAnimatedScrollHandler((e) => {
    scrollXSV.value = e.contentOffset.x;
  });

  // ---- JS: begin drag ----
  const beginDrag = (contentX: number) => {
    const idx = Math.max(0, Math.min(order.length - 1, Math.floor(contentX / SLOT)));
    const dragged = order[idx];
    if (!dragged) return;
    curOrderRef.current = [...order];
    setDragId(dragged.id);
    setScrollEnabled(false);
    dragX.value = contentX;
    grabSV.value = contentX - idx * SLOT;
    curIdxSV.value = idx;
    dragActiveSV.value = 1;
    activatedSV.value = 0;
    edgeSinceSV.value = -1;
    const m = new Map<string, number>();
    order.forEach((it, i) => m.set(it.id, i));
    setCurIdxMap(m);
  };

  // ---- JS: commit a swap (children re-position with a 140ms ease) ----
  const swapTo = useCallback(
    (target: number) => {
      const cur = curIdxSV.value;
      setOrder((prev) => {
        const arr = [...prev];
        const [moved] = arr.splice(cur, 1);
        arr.splice(target, 0, moved);
        curOrderRef.current = arr;
        return arr;
      });
      curIdxSV.value = target;
      const m = new Map<string, number>();
      curOrderRef.current.forEach((it, i) => m.set(it.id, i));
      setCurIdxMap(m);
    },
    [curIdxSV]
  );

  // ---- JS: end drag ----
  const endDrag = () => {
    dragActiveSV.value = 0;
    if (dragId) {
      const changed = curOrderRef.current.some((it, i) => it.id !== story.items[i]?.id);
      if (changed) onReorder(curOrderRef.current);
    }
    setDragId(null);
    setScrollEnabled(true);
  };

  // ---- worklet: frame loop — accelerating edge auto-scroll + swap detection ----
  const frame = useFrameCallback((info) => {
    if (dragActiveSV.value !== 1) return;
    const W = ribbonWSV.value;
    const visX = dragX.value - scrollXSV.value;

    let dir = 0;
    if (W > 0 && visX > W - EDGE_ZONE) dir = 1;
    else if (W > 0 && visX < EDGE_ZONE) dir = -1;

    if (dir !== 0) {
      if (edgeSinceSV.value < 0) edgeSinceSV.value = info.timeSinceFirstFrame;
      const hold = info.timeSinceFirstFrame - edgeSinceSV.value;
      const speed = Math.min(30, 4 + hold / 28); // px per frame, accelerating
      scrollXSV.value += dir * speed;
      scrollTo(scrollRef, scrollXSV.value, 0, false);
    } else {
      edgeSinceSV.value = -1;
    }

    const center = dragX.value - grabSV.value + SLOT / 2;
    const target = Math.max(0, Math.min(lengthSV.value - 1, Math.floor(center / SLOT)));
    if (target !== curIdxSV.value) {
      runOnJS(swapTo)(target);
    }
  }, false);

  useEffect(() => {
    frame.setActive(dragId !== null);
    return () => frame.setActive(false);
  }, [dragId, frame]);

  const pan = Gesture.Pan()
    .manualActivation(true)
    .onTouchesMove((_e, sm) => {
      if (dragActiveSV.value === 1 && activatedSV.value === 0) {
        sm.activate();
        activatedSV.value = 1;
      }
    })
    .onUpdate((e) => {
      dragX.value = e.absoluteX - 12 + scrollXSV.value;
    })
    .onEnd(() => {
      activatedSV.value = 0;
      runOnJS(endDrag)();
    })
    .onFinalize(() => {
      activatedSV.value = 0;
      runOnJS(endDrag)();
    });

  const longPress = Gesture.LongPress()
    .runOnJS(true)
    .minDuration(260)
    .onStart((e) => {
      beginDrag(e.absoluteX - 12 + scrollXSV.value);
    });

  const togglePin = (item: VaultItem) => {
    const pins = story.pins.includes(item.id)
      ? story.pins.filter((pid) => pid !== item.id)
      : [...story.pins, item.id];
    void setStoryPins(story.key, pins);
    useStoriesStore.setState({
      stories: useStoriesStore.getState().stories.map((s) =>
        s.key === story.key ? { ...s, pins } : s
      ),
    });
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>Timeline</Text>
        <Pressable
          style={[styles.pinModeChip, pinMode && styles.pinModeChipOn]}
          onPress={() => setPinMode((v) => !v)}
        >
          <Ionicons name="pin" size={12} color={pinMode ? colors.accent : colors.textMuted} />
          <Text style={[styles.pinModeText, pinMode && { color: colors.accent }]}>
            {pinMode ? 'Pin mode ON' : `References${pinCount > 0 ? ` (${pinCount})` : ''}`}
          </Text>
        </Pressable>
        <Text style={styles.headerHint}>hold & drag to reorder</Text>
      </View>
      <GestureDetector gesture={Gesture.Race(longPress, pan)}>
        <Animated.View
          style={styles.trackWrap}
          onLayout={(e) => {
            ribbonWSV.value = e.nativeEvent.layout.width;
          }}
        >
          <Animated.ScrollView
            ref={scrollRef}
            horizontal
            scrollEnabled={scrollEnabled}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={scrollHandler}
            contentContainerStyle={styles.trackContent}
          >
            <View style={{ width: order.length * SLOT, flexDirection: 'row' }}>
              {order.map((item, i) => (
                <RibbonThumb
                  key={item.id}
                  item={item}
                  origIdx={i}
                  curIdx={curIdxMap.get(item.id) ?? i}
                  isDragged={dragId === item.id}
                  dragX={dragX}
                  grabSV={grabSV}
                  isCurrent={i === currentIndex}
                  pinned={story.pins.includes(item.id)}
                  pinMode={pinMode}
                  onTap={() => (pinMode ? togglePin(item) : onSeekIndex(i))}
                />
              ))}
            </View>
          </Animated.ScrollView>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** One thumb: base position from the drag-start order, movement via shared values. */
const RibbonThumb = ({
  item,
  origIdx,
  curIdx,
  isDragged,
  dragX,
  grabSV,
  isCurrent,
  pinned,
  pinMode,
  onTap,
}: {
  item: VaultItem;
  origIdx: number;
  curIdx: number;
  isDragged: boolean;
  dragX: SharedValue<number>;
  grabSV: SharedValue<number>;
  isCurrent: boolean;
  pinned: boolean;
  pinMode: boolean;
  onTap: () => void;
}) => {
  const shift = useSharedValue(0);
  const isDraggedSV = useSharedValue(0);
  const grabLocal = useSharedValue(0);

  useEffect(() => {
    isDraggedSV.value = isDragged ? 1 : 0;
  }, [isDragged, isDraggedSV]);

  useEffect(() => {
    grabLocal.value = grabSV.value;
  }, [grabSV, isDragged]);

  useEffect(() => {
    if (!isDragged) shift.value = withTiming((curIdx - origIdx) * SLOT, { duration: 140 });
  }, [curIdx, origIdx, isDragged, shift]);

  const anim = useAnimatedStyle(() => {
    const translate =
      isDraggedSV.value === 1 ? dragX.value - grabLocal.value - origIdx * SLOT : shift.value;
    return { transform: [{ translateX: translate }] };
  });

  return (
    <Animated.View style={[styles.slot, { left: origIdx * SLOT }, anim]}>
      <Pressable
        onPress={onTap}
        style={[styles.thumbBtn, isCurrent && styles.thumbCurrent, pinned && styles.thumbPinned]}
      >
        <Thumb item={item} radius={6} showDuration={false} style={{ width: '100%', height: '100%' }} />
        {pinned && (
          <View style={styles.pinBadge}>
            <Ionicons name="pin" size={11} color={colors.accent} />
          </View>
        )}
        {pinMode && (
          <View style={[styles.pinBadge, { left: 'auto', right: 2 }]}>
            <Ionicons
              name={pinned ? 'checkmark-circle' : 'add-circle-outline'}
              size={13}
              color={pinned ? colors.accent : '#fff'}
            />
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: 'rgba(11,14,19,0.94)',
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingBottom: spacing.xs,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingTop: 8,
    paddingBottom: 4,
  },
  headerTitle: { color: colors.text, fontSize: 12, fontWeight: '700' },
  headerHint: { color: colors.textMuted, fontSize: 10, marginLeft: 'auto' },
  pinModeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pinModeChipOn: { borderColor: colors.accent, backgroundColor: colors.accentDim },
  pinModeText: { color: colors.textMuted, fontSize: 10, fontWeight: '600' },
  trackWrap: { overflow: 'hidden' },
  trackContent: { paddingHorizontal: spacing.md },
  slot: { position: 'absolute', width: 72, height: 88, top: 0 },
  thumbBtn: {
    width: 72,
    height: 88,
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  thumbCurrent: { borderColor: '#fff' },
  thumbPinned: { borderColor: colors.accent },
  pinBadge: {
    position: 'absolute',
    left: 2,
    top: 2,
    backgroundColor: 'rgba(11,14,19,0.85)',
    borderRadius: 7,
    padding: 1,
  },
});
