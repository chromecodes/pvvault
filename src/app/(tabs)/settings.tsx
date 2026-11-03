import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { getStats, type VaultStats } from '@/lib/db';
import { useVaultStore } from '@/lib/store';
import {
  deleteItemFiles,
  decryptedCacheSize,
  ensureVaultDirs,
  vaultSizeBytes,
  wipeVault,
} from '@/lib/vault';
import { wipeCache } from '@/lib/cache';
import { formatBytes } from '@/lib/format';
import { colors, spacing } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';

export default function SettingsScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [vaultBytes, setVaultBytes] = useState(0);
  const [cacheBytes, setCacheBytes] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getStats()
      .then((s) => {
        if (!alive) return;
        setStats(s);
        setVaultBytes(vaultSizeBytes());
        setCacheBytes(decryptedCacheSize());
      })
      .catch((e) => console.warn('stats failed', e));
    return () => {
      alive = false;
    };
  }, [dataVersion, busy]);

  const onWipeCache = async () => {
    await wipeCache();
    setCacheBytes(decryptedCacheSize());
    Alert.alert('Cache cleared', 'All decrypted copies were removed.');
  };

  const onWipeVault = () => {
    Alert.alert(
      'Delete entire vault?',
      'Every encrypted file and all metadata will be permanently destroyed. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            Alert.alert('Are you absolutely sure?', 'There is no recovery. Everything will be lost.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete everything',
                style: 'destructive',
                onPress: () => {
                  void (async () => {
                    setBusy(true);
                    try {
                      // delete files of all items first
                      const { listItems, clearAllItems } = await import('@/lib/db');
                      const all: VaultItem[] = [
                        ...(await listItems('image', 'dateAdded', 'desc')),
                        ...(await listItems('video', 'dateAdded', 'desc')),
                      ];
                      await deleteItemFiles(all);
                      await clearAllItems();
                      await wipeVault();
                      ensureVaultDirs();
                      bump();
                      Alert.alert('Vault deleted', 'The vault is now empty.');
                    } finally {
                      setBusy(false);
                    }
                  })();
                },
              },
            ]);
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.title}>Settings</Text>
      </View>

      {busy ? (
        <View style={styles.busyWrap}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      ) : (
        <View style={styles.body}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Vault contents</Text>
            <StatRow
              icon="images-outline"
              label="Images"
              value={stats ? `${stats.images} · ${formatBytes(stats.imageBytes)}` : '…'}
            />
            <StatRow
              icon="videocam-outline"
              label="Videos"
              value={stats ? `${stats.videos} · ${formatBytes(stats.videoBytes)}` : '…'}
            />
            <StatRow icon="folder-outline" label="Encrypted data on disk" value={formatBytes(vaultBytes)} />
            <StatRow icon="sparkles-outline" label="Decrypted cache" value={formatBytes(cacheBytes)} />
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Security</Text>
            <Text style={styles.securityText}>
              Files are encrypted with AES-256-GCM. The key lives in the Android Keystore and never
              leaves this device. Android auto-backup is disabled. Decrypted copies exist only in a
              private cache that is wiped when the app goes to the background.
            </Text>
          </View>

          <View style={styles.card}>
            <Pressable style={styles.actionRow} onPress={() => void onWipeCache()}>
              <Ionicons name="refresh-outline" size={20} color={colors.text} />
              <Text style={styles.actionText}>Clear decrypted cache</Text>
            </Pressable>
            <View style={styles.divider} />
            <Pressable style={styles.actionRow} onPress={onWipeVault}>
              <Ionicons name="warning-outline" size={20} color={colors.danger} />
              <Text style={[styles.actionText, { color: colors.danger }]}>Delete entire vault</Text>
            </Pressable>
          </View>

          <Text style={styles.footer}>PVVault v0.1.0 · MVP</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

function StatRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  return (
    <View style={styles.statRow}>
      <Ionicons name={icon} size={18} color={colors.textMuted} />
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  title: { color: colors.text, fontSize: 22, fontWeight: '700' },
  body: { flex: 1, paddingHorizontal: spacing.lg, gap: spacing.md },
  busyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardTitle: { color: colors.textMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase' },
  statRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statLabel: { color: colors.text, fontSize: 14, flex: 1 },
  statValue: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  securityText: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 4 },
  actionText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  divider: { height: 1, backgroundColor: colors.line },
  footer: { color: colors.textMuted, fontSize: 11, textAlign: 'center', marginTop: 'auto', paddingBottom: spacing.lg },
});
