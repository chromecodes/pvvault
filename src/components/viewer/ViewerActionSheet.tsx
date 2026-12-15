import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';
import type { VaultItem } from '@/lib/types';
import type { ViewerAction, ViewerActionId } from '@/lib/viewer-actions';
import { colors, radius, shadow, spacing, createThemedStyles } from '@/lib/theme';
import { useSheetMotion } from '../motion';

interface ViewerActionSheetProps {
  item: VaultItem;
  position: number;
  total: number;
  actions: ViewerAction[];
  onClose: () => void;
  onAction: (id: ViewerActionId) => void;
}

/** Presentation-only bottom sheet. Business logic stays in ViewerModal. */
export function ViewerActionSheet({
  item,
  position,
  total,
  actions,
  onClose,
  onAction,
}: ViewerActionSheetProps) {
  const insets = useSafeAreaInsets();
  const motion = useSheetMotion(onClose);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={motion.close}>
      <Animated.View style={[styles.backdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} accessibilityLabel="Close options" />
        <Animated.View
          style={[styles.sheet, motion.sheetStyle, { paddingBottom: Math.max(insets.bottom, 16) }]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text numberOfLines={1} style={styles.title}>{item.name}</Text>
              <Text style={styles.subtitle}>{position} of {total} · {item.type === 'video' ? 'Video' : 'Image'}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close options"
              hitSlop={8}
              onPress={motion.close}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {actions.map((action, actionIndex) => {
              const divider = actionIndex > 0 && actions[actionIndex - 1].group !== action.group;
              const color = action.danger ? colors.danger : action.selected ? '#ff7a90' : colors.text;
              return (
                <View key={action.id}>
                  {divider ? <View style={styles.divider} /> : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={action.label}
                    accessibilityState={{ disabled: !!action.disabled, selected: !!action.selected }}
                    disabled={action.disabled}
                    onPress={() => onAction(action.id)}
                    style={({ pressed }) => [
                      styles.row,
                      pressed && styles.pressed,
                      action.disabled && styles.disabled,
                    ]}
                  >
                    <View style={[styles.iconWrap, action.danger && styles.dangerIconWrap]}>
                      <Ionicons name={action.icon} size={21} color={color} />
                    </View>
                    <View style={styles.rowText}>
                      <Text style={[styles.rowLabel, { color }]}>{action.label}</Text>
                      {action.hint ? <Text style={styles.rowHint}>{action.hint}</Text> : null}
                    </View>
                    {!action.danger && !action.disabled ? (
                      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                    ) : null}
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = createThemedStyles({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.62)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surfaceElevated,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: 10,
    maxHeight: '84%',
    ...shadow.sheet,
  },
  handle: { alignSelf: 'center', width: 42, height: 4, borderRadius: 2, backgroundColor: colors.line },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg },
  headerText: { flex: 1, gap: 3 },
  title: { color: colors.text, fontSize: 16, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: 12 },
  closeButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 0 },
  scrollContent: { paddingHorizontal: spacing.sm, paddingBottom: spacing.xs },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: 7, borderRadius: radius.md },
  pressed: { backgroundColor: colors.surfaceAlt },
  disabled: { opacity: 0.42 },
  iconWrap: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceAlt },
  dangerIconWrap: { backgroundColor: colors.dangerDim },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { fontSize: 15, fontWeight: '600' },
  rowHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: spacing.xs, marginHorizontal: spacing.md },
});
