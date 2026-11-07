/*
 * Timeline ribbon built on react-native-draggable-flatlist:
 * - tap a thumb: seek the video there (or toggle reference in pin mode)
 * - hold a thumb: lift & drag to reorder (built-in autoscroll at the edges)
 * - 📌 pin mode: taps toggle reference-frame markers (persisted)
 */
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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

const THUMB_W = 72;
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

  const onDragEnd = useCallback(
    ({ data, from, to }: DragEndParams<VaultItem>) => {
      if (from === to) return;
      const changed = data.some((it, i) => it.id !== story.items[i]?.id);
      if (changed) onReorder(data);
    },
    [story.items, onReorder]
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
        style={[styles.thumbBtn, isActive && styles.dragging, isCurrent && styles.thumbCurrent, pinned && styles.thumbPinned]}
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
        <Text style={styles.headerHint}>hold & drag to reorder · tap to jump</Text>
      </View>
      <DraggableFlatList
        horizontal
        data={story.items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        onDragEnd={onDragEnd}
        containerStyle={{ height: THUMB_H + 12 }}
        contentContainerStyle={{ paddingHorizontal: spacing.md }}
        showsHorizontalScrollIndicator={false}
      />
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
  thumbBtn: {
    width: THUMB_W,
    height: THUMB_H,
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
