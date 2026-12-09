import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useImportQueueStore } from '@/lib/import-queue';
import { liveStatusLabel } from '@/lib/queue-labels';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';

/**
 * Floating pill shown on every screen while the background import queue is
 * busy. Non-blocking: tap to open the queue detail screen.
 */
export function ImportQueueBanner() {
  const router = useRouter();
  const pathname = usePathname();
  const active = useImportQueueStore((s) => s.active);
  const live = useImportQueueStore((s) => s.live);

  // Redundant on the queue detail screen itself.
  if ((!active && !live) || pathname === '/import-queue') return null;

  const label = live
    ? liveStatusLabel(live)
    : 'Import queued';

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      <Pressable
        style={({ pressed }) => [styles.pill, pressed && { opacity: 0.85 }]}
        onPress={() => router.push('/import-queue')}
      >
        <ActivityIndicator size="small" color={colors.accent} />
        <Text numberOfLines={1} style={styles.label}>
          {label}
        </Text>
        <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}

const styles = createThemedStyles({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 74, // above the tab bar on tab screens; floats over stack screens
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  label: { color: colors.text, fontSize: 13, fontWeight: '500', maxWidth: 220 },
});
