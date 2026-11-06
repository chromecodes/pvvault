/*
 * eslint-disable react-hooks/refs -- every ref here is touched only inside
 * gesture callbacks (never during render); the compiler lint cannot see that.
 */
/* eslint-disable react-hooks/refs */
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView as RNScrollView, type ScrollViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
/*
 * eslint-disable react-hooks/refs -- every ref here is only touched inside
 * gesture callbacks (never during render); the compiler lint cannot see that.
 */
import { Thumb } from './Thumb';
import { setStoryPins } from '@/lib/db';
import { useStoriesStore } from '@/lib/store';
import { colors, spacing } from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

const SLOT = 58; // thumb 52 + gap 6

interface Props {
  story: Story;
  currentIndex: number;
  playing: boolean;
  fps: number;
  onSeekIndex: (i: number) => void;
  onReorder: (items: VaultItem[]) => void;
}

/**
 * Timeline ribbon: every story image in order.
 * - tap a thumb: seek the video there
 * - hold + drag: reorder (live; video re-encodes on drop)
 * - 📌 pin mode: taps toggle reference frames
 */
export function TimelineRibbon({
  story,
  currentIndex,
  playing,
  fps,
  onSeekIndex,
  onReorder,
}: Props) {
  // manual order while dragging; falls back to the story order
  const [dragOrder, setDragOrder] = useState<VaultItem[] | null>(null);
  const order = dragOrder ?? story.items;

  const [dragId, setDragId] = useState<string | null>(null);
  const [pinMode, setPinMode] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollXRef = useRef(0);
  const ribbonXRef = useRef(0);
  const ribbonWRef = useRef(0);
  const drag = useRef({ index: 0, grabOffset: 0, active: false }).current;
  const activatedRef = useRef(false);
  const shifts = useRef(new Map<string, Animated.Value>()).current;
  const pinCount = story.pins.length;

  const getShift = (id: string): Animated.Value => {
    let v = shifts.get(id);
    if (!v) {
      v = new Animated.Value(0);
      shifts.set(id, v);
    }
    return v;
  };

  const beginDrag = (absoluteX: number) => {
    const contentX = absoluteX - 12 + scrollXRef.current;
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
  };

  const commitDrag = () => {
    if (!drag.active) return;
    drag.active = false;
    activatedRef.current = false;
    if (dragId) {
      getShift(dragId).setValue(0);
      const changed = order.some((it, i) => it.id !== story.items[i]?.id);
      if (changed) onReorder(order);
    }
    setDragId(null);
    setScrollEnabled(true);
  };

  const pan = Gesture.Pan()
    .runOnJS(true)
    .manualActivation(true)
    .onTouchesMove((_e, sm) => {
      if (dragId && drag.active && !activatedRef.current) {
        sm.activate();
        activatedRef.current = true;
      }
    })
    .onUpdate((e) => {
      if (!dragId || !drag.active) return;
      const contentX = e.absoluteX - 12 + scrollXRef.current;
      // dragged thumb follows the finger
      getShift(dragId).setValue(contentX - drag.grabOffset - drag.index * SLOT);
      // edge auto-scroll
      if (e.absoluteX > ribbonWRef.current - 44) {
        scrollRef.current?.scrollTo({ x: scrollXRef.current + 14, animated: false });
      } else if (e.absoluteX < 44) {
        scrollRef.current?.scrollTo({ x: Math.max(0, scrollXRef.current - 14), animated: false });
      }
      // slot swap when the thumb center crosses a neighbor
      const center = contentX - drag.grabOffset + SLOT / 2;
      const target = Math.max(0, Math.min(order.length - 1, Math.floor(center / SLOT)));
      if (target !== drag.index) {
        const arr = [...order];
        const [moved] = arr.splice(drag.index, 1);
        arr.splice(target, 0, moved);
        drag.index = target;
        setDragOrder(arr);
      }
    })
    .onEnd(() => commitDrag())
    .onFinalize(() => commitDrag());

  const longPress = Gesture.LongPress()
    .runOnJS(true)
    .minDuration(260)
    .onStart((e) => beginDrag(e.absoluteX));

  const togglePin = (item: VaultItem) => {
    const pins = story.pins.includes(item.id)
      ? story.pins.filter((pid: string) => pid !== item.id)
      : [...story.pins, item.id];
    void setStoryPins(story.key, pins);
    // marker only — manual order stays authoritative
    updateStoryPins(story.key, pins);
  };

  const autoCenter = (idx: number) => {
    if (dragId || ribbonWRef.current <= 0) return;
    scrollRef.current?.scrollTo({
      x: Math.max(0, idx * SLOT - ribbonWRef.current / 2 + SLOT / 2),
      animated: true,
    });
  };

  useEffect(() => {
    if (playing) autoCenter(currentIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, playing]);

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
            {pinMode ? 'Pin mode ON' : `References ${pinCount > 0 ? `(${pinCount})` : ''}`}
          </Text>
        </Pressable>
        <Text style={styles.headerHint}>hold & drag · tap to jump</Text>
      </View>
      <GestureDetector gesture={Gesture.Race(longPress, pan)}>
        <View
          style={styles.trackWrap}
          onLayout={(e) => {
            ribbonWRef.current = e.nativeEvent.layout.width;
            // content starts after the track's horizontal padding
            ribbonXRef.current = 12;
          }}
        >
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
                      <Thumb item={item} radius={6} showDuration={false} />
                      {pinned && (
                        <View style={styles.pinBadge}>
                          <Ionicons name="pin" size={10} color={colors.accent} />
                        </View>
                      )}
                      {pinMode && (
                        <View style={[styles.pinBadge, { right: 2 }]}>
                          <Ionicons
                            name={pinned ? 'checkmark-circle' : 'add-circle-outline'}
                            size={12}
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

// updates the story's pins without touching the manual order
function updateStoryPins(key: string, pins: string[]) {
  useStoriesStore.setState({
    stories: useStoriesStore.getState().stories.map((s) =>
      s.key === key ? { ...s, pins } : s
    ),
  });
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: 'rgba(11,14,19,0.92)',
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingBottom: spacing.sm,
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
  slot: { width: 52, marginRight: 6 },
  slotDragging: { zIndex: 10, elevation: 10 },
  thumbBtn: { width: 52, height: 52, borderRadius: 6, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent' },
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
