/*
 * Timeline ribbon built on react-native-draggable-flatlist:
 * - tap a thumb: seek the video there
 * - hold a thumb: lift & drag to reorder individual frames (references stay
 *   anchored; non-reference frames move freely around them)
 * - Pin mode: tap frames to add/remove them as reference frames
 * - Swap mode: tap two reference frames to swap their order (e.g. #1 ↔ #3)
 * - hovering at the screen edge: autoscroll ACCELERATES the longer you hold
 *   (custom loop — the lib's built-in autoscroll doesn't fire in horizontal mode)
 */
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  type FlatList,
} from 'react-native';
import DraggableFlatList, {
  type DragEndParams,
  type RenderItemParams,
} from 'react-native-draggable-flatlist';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { colors, spacing, createThemedStyles} from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

const SLOT = 78; // thumb 72 + gap 6
const THUMB_H = 88;

interface Props {
  story: Story;
  currentIndex: number;
  /** a reference is being re-computed — block edits and show a loader */
  busy?: boolean;
  /** the encoded video is behind the timeline order (tap Rebuild to apply) */
  stale?: boolean;
  onSeekIndex: (i: number) => void;
  onReorder: (items: VaultItem[]) => void;
  onPinToggle: (itemId: string, pinned: boolean) => void;
  onSwapPins: (aId: string, bId: string) => void;
}

export function TimelineRibbon({
  story,
  currentIndex,
  busy = false,
  stale = false,
  onSeekIndex,
  onReorder,
  onPinToggle,
  onSwapPins,
}: Props) {
  const [pinMode, setPinMode] = useState(false);
  const [swapMode, setSwapMode] = useState(false);
  const [swapSel, setSwapSel] = useState<string | null>(null);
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
      if (from === to || busy) {
        stopAutoscroll();
        return;
      }
      const changed = data.some((it, i) => it.id !== story.items[i]?.id);
      if (changed) onReorder(data);
      stopAutoscroll();
    },
    [story.items, onReorder, stopAutoscroll, busy]
  );

  const onDragBegin = useCallback(
    (index: number) => {
      hoverIdxRef.current = index;
      startAutoscroll();
    },
    [startAutoscroll]
  );

  // Persistence + re-ordering live in the screen handler (single source of truth).
  const togglePin = (item: VaultItem) => {
    onPinToggle(item.id, !story.pins.includes(item.id));
  };

  const onPressThumb = (item: VaultItem, idx: number) => {
    if (busy) return;
    // The video still shows the old order while staged — don't seek to a frame
    // index that no longer matches it.
    if (stale && !pinMode && !swapMode) return;
    if (swapMode) {
      if (!story.pins.includes(item.id)) return; // only references can be swapped
      if (!swapSel) {
        setSwapSel(item.id);
        return;
      }
      if (swapSel === item.id) {
        setSwapSel(null);
        return;
      }
      onSwapPins(swapSel, item.id);
      setSwapSel(null);
      return;
    }
    if (pinMode) {
      togglePin(item);
      return;
    }
    onSeekIndex(idx);
  };

  const enterPinMode = () => {
    setSwapMode(false);
    setSwapSel(null);
    setPinMode((v) => !v);
  };

  const enterSwapMode = () => {
    setPinMode(false);
    setSwapSel(null);
    setSwapMode((v) => !v);
  };

  const hint = swapMode
    ? swapSel
      ? 'tap another ref to swap'
      : 'tap two refs to swap'
    : pinMode
      ? 'tap frames to add/remove'
      : stale
        ? 'order staged · tap Rebuild to preview'
        : pinCount > 0
          ? 'numbered refs · rest follows'
          : 'hold & drag to reorder';

  const renderItem = ({ item, drag, isActive, getIndex }: RenderItemParams<VaultItem>) => {
    const idx = getIndex() ?? 0;
    const pinned = story.pins.includes(item.id);
    const pinNumber = pinned ? story.pins.indexOf(item.id) + 1 : 0;
    const isCurrent = idx === currentIndex;
    const startsGroup = idx > 0 && (story.groupStarts ?? []).includes(idx);
    const selected = swapMode && swapSel === item.id;
    const dimmed = swapMode && !pinned;
    return (
      <View style={styles.itemWrap}>
        {startsGroup ? <View pointerEvents="none" style={styles.groupDivider} /> : null}
        {/* References aren't draggable — reorder them with the Swap control. */}
        <Pressable
          onLongPress={busy || swapMode || pinMode || pinned ? undefined : drag}
          disabled={isActive || busy}
          onPress={() => onPressThumb(item, idx)}
          style={[
            styles.thumbBtn,
            isActive && styles.dragging,
            isCurrent && styles.thumbCurrent,
            pinned && styles.thumbPinned,
            selected && styles.thumbSelected,
            dimmed && styles.thumbDim,
          ]}
        >
          <Thumb item={item} radius={6} showDuration={false} style={{ width: '100%', height: '100%' }} />
          {pinned && (
            <View style={styles.pinBadge}>
              <Text style={styles.pinBadgeText}>{pinNumber}</Text>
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
          {swapMode && pinned && (
            <View style={[styles.pinBadge, { left: 'auto', right: 2 }]}>
              <Ionicons
                name="swap-horizontal"
                size={13}
                color={selected ? '#fff' : colors.accent}
              />
            </View>
          )}
        </Pressable>
      </View>
    );
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>Timeline</Text>
        <Pressable
          style={[styles.pinModeChip, pinMode && styles.pinModeChipOn]}
          onPress={enterPinMode}
          disabled={busy}
        >
          <Ionicons name="pin" size={12} color={pinMode ? colors.accent : colors.textMuted} />
          <Text style={[styles.pinModeText, pinMode && { color: colors.accent }]}>
            {`References${pinCount > 0 ? ` (${pinCount})` : ''}`}
          </Text>
        </Pressable>
        {pinCount >= 2 && (
          <Pressable
            style={[styles.pinModeChip, swapMode && styles.pinModeChipOn]}
            onPress={enterSwapMode}
            disabled={busy}
          >
            <Ionicons
              name="swap-horizontal"
              size={12}
              color={swapMode ? colors.accent : colors.textMuted}
            />
            <Text style={[styles.pinModeText, swapMode && { color: colors.accent }]}>Swap</Text>
          </Pressable>
        )}
        {busy ? (
          <View style={styles.busyChip}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.busyText}>Reordering…</Text>
          </View>
        ) : (
          <Text numberOfLines={1} style={styles.headerHint}>
            {hint}
          </Text>
        )}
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

const styles = createThemedStyles({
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
  headerHint: { color: colors.textMuted, fontSize: 10, marginLeft: 'auto', flexShrink: 1 },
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
  busyChip: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  busyText: { color: colors.accent, fontSize: 10, fontWeight: '700' },
  listWrap: { overflow: 'hidden' },
  itemWrap: { width: 72, height: 88, marginRight: 6 },
  groupDivider: {
    position: 'absolute',
    left: -4,
    top: 10,
    bottom: 10,
    width: 2,
    borderRadius: 1,
    backgroundColor: colors.accent,
    opacity: 0.55,
  },
  thumbBtn: {
    width: '100%',
    height: '100%',
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  pinBadgeText: { color: colors.accent, fontSize: 10, fontWeight: '800', minWidth: 9, textAlign: 'center' },
  dragging: { borderColor: colors.accent, opacity: 0.85 },
  thumbCurrent: { borderColor: '#fff' },
  thumbPinned: { borderColor: colors.accent },
  thumbSelected: { borderColor: colors.ok, borderWidth: 3 },
  thumbDim: { opacity: 0.35 },
  pinBadge: {
    position: 'absolute',
    left: 2,
    top: 2,
    backgroundColor: 'rgba(11,14,19,0.85)',
    borderRadius: 7,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
});
