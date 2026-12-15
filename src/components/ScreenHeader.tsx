import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useEntrance, MotionPressable } from './motion';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';

/** Consistent top header used across the tabs. */
export function ScreenHeader({
  title,
  subtitle,
  onBack,
  actions,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  actions?: ReactNode;
}) {
  const titleMotion = useEntrance({ y: -8 });
  const actionMotion = useEntrance({ y: -4, delay: 70 });
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.row}>
        {onBack ? (
          <HeaderIconButton icon="arrow-back" accessibilityLabel="Back" onPress={onBack} />
        ) : null}
        <Animated.View style={[styles.titleWrap, titleMotion]}>
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          {subtitle ? (
            <Text numberOfLines={1} style={styles.subtitle}>
              {subtitle}
            </Text>
          ) : null}
        </Animated.View>
        {actions ? <Animated.View style={[styles.actions, actionMotion]}>{actions}</Animated.View> : null}
      </View>
    </SafeAreaView>
  );
}

export function HeaderIconButton({
  icon,
  onPress,
  color = colors.text,
  size = 22,
  round = false,
  accessibilityLabel,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  color?: string;
  size?: number;
  round?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <MotionPressable
      hitSlop={10}
      onPress={onPress}
      style={[styles.iconBtn, round && styles.iconBtnRound]}
      accessibilityLabel={accessibilityLabel ?? String(icon)}
    >
      <Ionicons name={icon} size={size} color={color} />
    </MotionPressable>
  );
}

const styles = createThemedStyles({
  safe: { backgroundColor: colors.bg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  titleWrap: { flex: 1 },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  iconBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  iconBtnRound: {
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
});
