import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { getStats, type VaultStats } from '@/lib/db';
import { vaultSizeBytes } from '@/lib/vault';
import { useVaultStore } from '@/lib/store';
import { SETTINGS_DESTINATIONS, type SettingsDestination } from '@/lib/settings-navigation';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { VaultSummary } from '@/components/settings/VaultSummary';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';

const GROUPS: { title: SettingsDestination['group']; ids: SettingsDestination['id'][] }[] = [
  { title: 'Personalize', ids: ['appearance'] },
  { title: 'Library', ids: ['library', 'enhance', 'image'] },
  { title: 'Protection', ids: ['privacy'] },
  { title: 'App', ids: ['video', 'storage', 'system'] },
];

export default function SettingsOverview() {
  const dataVersion = useVaultStore((state) => state.dataVersion);
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [vaultBytes, setVaultBytes] = useState(0);

  useEffect(() => {
    let alive = true;
    getStats().then((value) => {
      if (!alive) return;
      setStats(value);
      setVaultBytes(vaultSizeBytes());
    }).catch((error) => console.warn('settings stats failed', error));
    return () => { alive = false; };
  }, [dataVersion]);

  return (
    <View style={styles.safe}>
      <ScreenHeader title="Settings" subtitle="Vault, preferences & app controls" />
      <ScrollView style={styles.body} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <VaultSummary stats={stats} vaultBytes={vaultBytes} />
        {GROUPS.map((group) => (
          <View key={group.title} style={styles.group}>
            <Text style={styles.groupTitle}>{group.title}</Text>
            <View style={styles.groupCard}>
              {group.ids.map((id) => {
                const destination = SETTINGS_DESTINATIONS.find((item) => item.id === id)!;
                return (
                  <SettingsRow
                    key={destination.id}
                    icon={destination.icon}
                    title={destination.title}
                    subtitle={destination.subtitle}
                    onPress={() => router.push(destination.route as Href)}
                  />
                );
              })}
            </View>
          </View>
        ))}
        <Text style={styles.footer}>Private by design · settings stored in the encrypted vault</Text>
      </ScrollView>
    </View>
  );
}

const styles = createThemedStyles({
  safe: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.xl },
  group: { gap: spacing.sm },
  groupTitle: { color: colors.textMuted, fontSize: 13, fontWeight: '700', paddingHorizontal: spacing.xs },
  groupCard: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.lineSoft, paddingVertical: spacing.xs },
  footer: { color: colors.textFaint, fontSize: 11, textAlign: 'center', lineHeight: 17 },
});
