/*
 * Timeline ribbon built on react-native-draggable-flatlist:
 * - tap a thumb: seek the video there (or toggle reference in pin mode)
 * - hold a thumb: lift & drag to reorder
 * - hovering at the screen edge: autoscroll ACCELERATES the longer you hold
 *   (custom loop — the lib's built-in autoscroll doesn't fire in horizontal mode)
 */
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type FlatList } from 'react-native';
import DraggableFlatList, {
  type DragEndParams,
  type RenderItemParams,
} from 'react-native-draggable-flatlist';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { setStoryPins } from '@/lib/db';
import { useStoriesStore } from '@/lib/store';
import { colors, spacing } from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

const SLOT = 78; // thumb 72 + gap 6
const THUMB_H = 88;

interface Props {
  story: Story;
  currentIndex: number;
  onSeekIndex: (i: number) => void;
  onReorder: (items: VaultItem[]) => void;
}

export function TimelineRibbon({ story, currentIndex, onSeekIndex, onReorder }: Props) {
  const [pinMode, setPinMode] = useState(false);
  const pinCount = story.pins.length;

  const listRef = useRef<FlatList<VaultItem> | null>(null);
  const containerWRef = useRef(0);
  const scrollXRef = useRef(0);
  const hoverIdxRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const edgeStartRef = useRef<number | null>(null);

  const stopAutoscroll = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    edgeStartRef.current = null;
  }, []);

  const startAutoscroll = useCallback(() => {
    stopAutoscroll();
    timerRef.current = setInterval(() => {
      if (story.items.length < 3 || containerWRef.current <= 0) return;
      const visStart = Math.floor(scrollXRef.current / SLOT);
      const visCount = Math.ceil(containerWRef.current / SLOT);
      const hover = hoverIdxRef.current;

      let dir = 0;
      if (hover <= visStart) dir = -1;
      else if (hover >= visStart + visCount - 1) dir = 1;
      if (dir === 0) {
        edgeStartRef.current = null;
        return;
      }

      // accelerate: the longer the hold at the edge, the faster it scrolls
      const now = Date.now();
      if (edgeStartRef.current == null) edgeStartRef.current = now;
      const hold = now - edgeStartRef.current;
      const speed = Math.min(30, 5 + hold / 25); // px per tick, capped

      const offset = Math.max(
        0,
        Math.min(story.items.length * SLOT - containerWRef.current, scrollXRef.current + dir * speed)
      );
      scrollXRef.current = offset;
      listRef.current?.scrollToOffset({ offset, animated: false });
    }, 16);
  }, [stopAutoscroll, story.items.length]);

  const onDragEnd = useCallback(
    ({ data, from, to }: DragEndParams<VaultItem>) => {
      if (from === to) {
        stopAutoscroll();
        return;
      }
      const changed = data.some((it, i) => it.id !== story.items[i]?.id);
      if (changed) onReorder(data);
      stopAutoscroll();
    },
    [story.items, onReorder, stopAutoscroll]
  );

  const onDragBegin = useCallback(
    (index: number) => {
      hoverIdxRef.current = index;
      startAutoscroll();
    },
    [startAutoscroll]
  );

  const togglePin = (item: VaultItem) => {
    const pins = story.pins.includes(item.id)
      ? story.pins.filter((pid) => pid !== item.id)
      : [...story.pins, item.id];
    void setStoryPins(story.key, pins);
    // marker only — the manual order stays authoritative
    useStoriesStore.setState({
      stories: useStoriesStore.getState().stories.map((s) =>
        s.key === story.key ? { ...s, pins } : s
      ),
    });
  };

  const renderItem = ({ item, drag, isActive, getIndex }: RenderItemParams<VaultItem>) => {
    const idx = getIndex() ?? 0;
    const pinned = story.pins.includes(item.id);
    const isCurrent = idx === currentIndex;
    return (
      <Pressable
        onLongPress={drag}
        disabled={isActive}
        onPress={() => (pinMode ? togglePin(item) : onSeekIndex(idx))}
        style={[
          styles.thumbBtn,
          isActive && styles.dragging,
          isCurrent && styles.thumbCurrent,
          pinned && styles.thumbPinned,
        ]}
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
    );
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
        <Text style={styles.headerHint}>hold & drag to reorder · hover edge to scroll</Text>
      </View>
      <View
        style={styles.listWrap}
        onLayout={(e) => {
          containerWRef.current = e.nativeEvent.layout.width;
        }}
      >
        <DraggableFlatList
          ref={listRef as never}
          horizontal
          data={story.items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          onDragBegin={onDragBegin}
          onDragEnd={onDragEnd}
          onPlaceholderIndexChange={(idx: number) => {
            hoverIdxRef.current = idx;
          }}
          onScrollOffsetChange={(offset) => {
            scrollXRef.current = offset;
          }}
          autoscrollSpeed={0}
          containerStyle={{ height: THUMB_H + 12 }}
          contentContainerStyle={{ paddingHorizontal: spacing.md }}
          showsHorizontalScrollIndicator={false}
        />
      </View>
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
  listWrap: { overflow: 'hidden' },
  thumbBtn: {
    width: 72,
    height: 88,
    marginRight: 6,
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  dragging: { borderColor: colors.accent, opacity: 0.85 },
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
