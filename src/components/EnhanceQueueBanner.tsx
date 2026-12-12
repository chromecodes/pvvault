import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useUpscaleQueueStore } from '@/lib/upscale-queue';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';

/**
 * Floating pill shown while the batch enhance queue is busy (import-queue
 * banner pattern). Progress shows TILE COUNTS, not % alone (locked decision).
 */
export function EnhanceQueueBanner() {
  const router = useRouter();
  const pathname = usePathname();
  const active = useUpscaleQueueStore((s) => s.active);
  const live = useUpscaleQueueStore((s) => s.live);
  const jobs = useUpscaleQueueStore((s) => s.jobs);

  if (pathname === '/enhance-queue') return null;
  if (!active && !live) return null;

  const done = jobs.filter((j) => j.status === 'done').length;
  const totalJobs = jobs.length;
  const label = live
    ? `Enhancing · tile ${live.tilesDone}/${live.tilesTotal || '…'}`
    : 'Enhance queued';

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      <Pressable
        style={({ pressed }) => [styles.pill, pressed && { opacity: 0.85 }]}
        onPress={() => router.push('/enhance-queue')}
      >
        <ActivityIndicator size="small" color={colors.accent} />
        <Text numberOfLines={1} style={styles.label}>
          {totalJobs > 1 ? `${done + 1}/${totalJobs} · ${label}` : label}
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
    bottom: 74,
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
  label: { color: colors.text, fontSize: 13, fontWeight: '500', maxWidth: 240 },
});
