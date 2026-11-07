/*
 * eslint-disable react-hooks/refs -- refs here are only touched inside gesture
 * callbacks and press handlers, never during render; the compiler lint cannot
 * see the call context through the gesture builder chain.
 */
/* eslint-disable react-hooks/refs */
import { useCallback, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  ScrollView as RNScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { setStoryPins } from '@/lib/db';
import { useStoriesStore } from '@/lib/store';
import { colors, spacing } from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

const SLOT = 78; // thumb 72 + gap 6

interface Props {
  story: Story;
  currentIndex: number;
  playing: boolean;
  onSeekIndex: (i: number) => void;
  onReorder: (items: VaultItem[]) => void;
}

/**
 * Timeline ribbon: every story image in order.
 * - tap a thumb: seek the video there
 * - hold + drag: reorder manually (drop applies; press Rebuild to render)
 * - 📌 pin mode: taps toggle reference-frame markers
 */
export function TimelineRibbon({
  story,
  currentIndex,
  playing,
  onSeekIndex,
  onReorder,
}: Props) {
  const [dragOrder, setDragOrder] = useState<VaultItem[] | null>(null);
  const order = dragOrder ?? story.items;

  const [dragId, setDragId] = useState<string | null>(null);
  const [pinMode, setPinMode] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollXRef = useRef(0);
  const drag = useRef({ index: 0, grabOffset: 0, active: false }).current;
  const activatedRef = useRef(false);
  const shifts = useRef(new Map<string, Animated.Value>()).current;
  const pinCount = story.pins.length;

  const getShift = useCallback(
    (id: string): Animated.Value => {
      let v = shifts.get(id);
      if (!v) {
        v = new Animated.Value(0);
        shifts.set(id, v);
      }
      return v;
    },
    [shifts]
  );

  const beginDrag = useCallback(
    (contentX: number) => {
      const idx = Math.max(0, Math.min(order.length - 1, Math.floor(contentX / SLOT)));
      const dragged = order[idx];
      if (!dragged) return;
      setDragOrder([...order]);
      setDragId(dragged.id);
      setScrollEnabled(false);
      drag.index = idx;
      drag.grabOffset = contentX - idx * SLOT;
      drag.active = true;
      activatedRef.current = false;
      getShift(dragged.id).setValue(0);
    },
    [order, drag, getShift]
  );

  const updateDrag = useCallback(
    (contentX: number) => {
      if (!dragId || !drag.active) return;
      getShift(dragId).setValue(contentX - drag.grabOffset - drag.index * SLOT);
      const center = contentX - drag.grabOffset + SLOT / 2;
      const target = Math.max(0, Math.min(order.length - 1, Math.floor(center / SLOT)));
      if (target !== drag.index) {
        const arr = [...order];
        const [moved] = arr.splice(drag.index, 1);
        arr.splice(target, 0, moved);
        drag.index = target;
        setDragOrder(arr);
      }
    },
    [dragId, drag, order, getShift]
  );

  const endDrag = useCallback(() => {
    if (!drag.active) return;
    drag.active = false;
    activatedRef.current = false;
    if (dragId) getShift(dragId).setValue(0);
    const changed = order.some((it, i) => it.id !== story.items[i]?.id);
    if (changed) onReorder(order);
    setDragId(null);
    setScrollEnabled(true);
  }, [drag, dragId, order, story.items, getShift, onReorder]);

  // content X inside the strip = screen X - ribbon padding + scroll offset
  const pan = Gesture.Pan()
    .runOnJS(true)
    .manualActivation(true)
    .onTouchesMove((_e, stateManager) => {
      if (dragId && drag.active && !activatedRef.current) {
        stateManager.activate();
        activatedRef.current = true;
      }
    })
    .onUpdate((e) => {
      if (!dragId || !drag.active) return;
      updateDrag(e.absoluteX - 12 + scrollXRef.current);
    })
    .onEnd(() => endDrag())
    .onFinalize(() => endDrag());

  const longPress = Gesture.LongPress()
    .runOnJS(true)
    .minDuration(260)
    .onStart((e) => beginDrag(e.absoluteX - 12 + scrollXRef.current));

  const togglePin = (item: VaultItem) => {
    const pins = story.pins.includes(item.id)
      ? story.pins.filter((pid: string) => pid !== item.id)
      : [...story.pins, item.id];
    void setStoryPins(story.key, pins);
    // marker only — the manual order stays authoritative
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
        <View style={styles.trackWrap}>
          <RNScrollView
            ref={scrollRef}
            horizontal
            scrollEnabled={scrollEnabled}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={(e) => {
              scrollXRef.current = e.nativeEvent.contentOffset.x;
            }}
            contentContainerStyle={styles.trackContent}
          >
            <View style={{ width: order.length * SLOT, flexDirection: 'row' }}>
              {order.map((item, i) => {
                const pinned = story.pins.includes(item.id);
                const isCurrent = i === currentIndex;
                return (
                  <Animated.View
                    key={item.id}
                    style={[
                      styles.slot,
                      { transform: [{ translateX: getShift(item.id) }] },
                      dragId === item.id && styles.slotDragging,
                    ]}
                  >
                    <Pressable
                      onPress={() => (pinMode ? togglePin(item) : onSeekIndex(i))}
                      style={[styles.thumbBtn, isCurrent && styles.thumbCurrent, pinned && styles.thumbPinned]}
                    >
                      <Thumb
                        item={item}
                        radius={6}
                        showDuration={false}
                        style={{ width: '100%', height: '100%' }}
                      />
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
              })}
            </View>
          </RNScrollView>
        </View>
      </GestureDetector>
    </View>
  );
}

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
  slot: { width: 72, marginRight: 6 },
  slotDragging: { zIndex: 10, elevation: 10 },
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
