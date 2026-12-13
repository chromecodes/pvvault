import { useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { MotionItem, useSheetMotion } from './motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { colors, radius, shadow, spacing, createThemedStyles} from '@/lib/theme';
import type { Story } from '@/lib/types';

/**
 * Pick another story to fold into the current one. Merging persists a merge
 * group, so the combined story survives rebuilds; references from both stories
 * are kept.
 */
export function MergeSheet({
  current,
  stories,
  onClose,
  onMerge,
}: {
  current: Story;
  stories: Story[];
  onClose: () => void;
  /** performs the merge; resolves when the vault has been updated */
  onMerge: (other: Story) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const others = stories.filter((s) => s.key !== current.key);

  const confirm = (other: Story) => {
    if (mergingKey) return;
    Alert.alert(
      'Merge stories?',
      `“${other.title}” (${other.items.length} frames) will be folded into “${current.title}”. References from both are kept; this cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Merge', onPress: () => void run(other) },
      ]
    );
  };

  const run = async (other: Story) => {
    setMergingKey(other.key);
    try {
      await onMerge(other);
    } catch (e) {
      Alert.alert('Merge failed', String(e instanceof Error ? e.message : e));
    } finally {
      setMergingKey(null);
    }
  };

  const motion = useSheetMotion(onClose, !!mergingKey);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={motion.close}>
      <Animated.View style={[styles.backdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} />
        <Animated.View
          style={[styles.sheet, motion.sheetStyle, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}
        >
          <View style={styles.handle} />

          <View style={styles.head}>
            <View style={styles.headIcon}>
              <Ionicons name="git-merge-outline" size={20} color={colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Merge story</Text>
              <Text numberOfLines={1} style={styles.subtitle}>
                Fold another story into “{current.title}”
              </Text>
            </View>
            <Pressable hitSlop={10} onPress={motion.close} disabled={!!mergingKey} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={mergingKey ? colors.textFaint : colors.textMuted} />
            </Pressable>
          </View>

          {others.length === 0 ? (
            <Text style={styles.empty}>No other stories to merge with.</Text>
          ) : (
            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {others.map((other, index) => {
                const busy = mergingKey === other.key;
                return (
                  <MotionItem key={other.key} index={index}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.row,
                      pressed && { opacity: 0.7 },
                      !!mergingKey && mergingKey !== other.key && { opacity: 0.4 },
                    ]}
                    onPress={() => confirm(other)}
                    disabled={!!mergingKey}
                  >
                    <Thumb
                      item={other.items[0]}
                      radius={radius.sm}
                      style={styles.rowThumb}
                      showDuration={false}
                    />
                    <View style={styles.rowBody}>
                      <Text numberOfLines={1} style={styles.rowTitle}>
                        {other.title}
                      </Text>
                      <Text style={styles.rowSub}>
                        {other.items.length} frames
                        {other.pins.length > 0 ? ` · ${other.pins.length} reference${other.pins.length === 1 ? '' : 's'}` : ''}
                      </Text>
                    </View>
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : (
                      <Ionicons name="add-circle-outline" size={22} color={colors.accent} />
                    )}
                  </Pressable>
                  </MotionItem>
                );
              })}
              <Text style={styles.hint}>
                Merged stories stay together even if grouping settings change.
              </Text>
            </ScrollView>
          )}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = createThemedStyles({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surfaceElevated,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    ...shadow.sheet,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: spacing.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  headIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  closeBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  list: { maxHeight: 420 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  rowThumb: { width: 56, height: 56 },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  rowSub: { color: colors.textMuted, fontSize: 12 },
  empty: { color: colors.textMuted, fontSize: 13, paddingVertical: spacing.lg, textAlign: 'center' },
  hint: { color: colors.textFaint, fontSize: 11, lineHeight: 16, paddingVertical: spacing.sm },
});
