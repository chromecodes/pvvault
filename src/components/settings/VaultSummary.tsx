import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { VaultStats } from '@/lib/db';
import { formatBytes } from '@/lib/format';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';

export function VaultSummary({ stats, vaultBytes }: { stats: VaultStats | null; vaultBytes: number }) {
  const total = stats ? stats.images + stats.videos : 0;
  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.iconWrap}><Ionicons name="shield-checkmark" size={25} color={colors.accent} /></View>
        <View style={styles.heading}>
          <Text style={styles.title}>Private vault</Text>
          <Text style={styles.subtitle}>{stats ? `${total} item${total === 1 ? '' : 's'} · ${formatBytes(vaultBytes)}` : 'Reading vault statistics…'}</Text>
        </View>
        <View style={styles.badge}><Ionicons name="lock-closed" size={11} color={colors.ok} /><Text style={styles.badgeText}>On-device</Text></View>
      </View>
      <View style={styles.metrics}>
        <Text style={styles.metric}><Text style={styles.metricValue}>{stats?.images ?? '…'}</Text> images</Text>
        <View style={styles.metricDivider} />
        <Text style={styles.metric}><Text style={styles.metricValue}>{stats?.videos ?? '…'}</Text> videos</Text>
        <View style={styles.metricDivider} />
        <Text style={styles.metric}><Text style={styles.metricValue}>{formatBytes(vaultBytes)}</Text> stored</Text>
      </View>
    </View>
  );
}

const styles = createThemedStyles({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.lineSoft, padding: spacing.lg, gap: spacing.lg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconWrap: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.accentDim, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, gap: 3 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.accentDim, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 5 },
  badgeText: { color: colors.ok, fontSize: 10, fontWeight: '800' },
  metrics: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.md },
  metric: { color: colors.textMuted, fontSize: 11 },
  metricValue: { color: colors.text, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metricDivider: { width: 1, height: 16, backgroundColor: colors.lineSoft },
});
