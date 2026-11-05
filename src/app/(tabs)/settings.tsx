import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { getStats, type VaultStats } from '@/lib/db';
import {
  STORY_FPS,
  STORY_PACES,
  STORY_THRESHOLDS,
  useVaultStore,
  type StoryFit,
} from '@/lib/store';

import {
  backfillEmbeddings,
  embeddingCoverage,
  isModelReady,
  type BackfillProgress,
} from '@/lib/embeddings';
import { deleteItemFiles, ensureVaultDirs, vaultSizeBytes, wipeVault } from '@/lib/vault';
import { formatBytes } from '@/lib/format';
import { colors, spacing } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';

export default function SettingsScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);
  const storyThreshold = useVaultStore((s) => s.storyThreshold);
  const setStoryThreshold = useVaultStore((s) => s.setStoryThreshold);
  const storyPace = useVaultStore((s) => s.storyPace);
  const setStoryPace = useVaultStore((s) => s.setStoryPace);
  const storyFps = useVaultStore((s) => s.storyFps);
  const setStoryFps = useVaultStore((s) => s.setStoryFps);
  const storyFit = useVaultStore((s) => s.storyFit);
  const setStoryFit = useVaultStore((s) => s.setStoryFit);
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [vaultBytes, setVaultBytes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [coverage, setCoverage] = useState<{ embedded: number; total: number }>({
    embedded: 0,
    total: 0,
  });
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState<BackfillProgress | null>(null);
  const [modelOk, setModelOk] = useState<boolean | null>(null);

  const refreshCoverage = () => {
    void embeddingCoverage().then(setCoverage);
  };

  useEffect(() => {
    refreshCoverage();
    void isModelReady().then(setModelOk);
  }, []);

  useEffect(() => {
    let alive = true;
    getStats()
      .then((s) => {
        if (!alive) return;
        setStats(s);
        setVaultBytes(vaultSizeBytes());
        refreshCoverage();
      })
      .catch((e) => console.warn('stats failed', e));
    return () => {
      alive = false;
    };
  }, [dataVersion, busy]);

  const onBuildIndex = () => {
    if (building) return;
    setBuilding(true);
    setBuildProgress(null);
    void backfillEmbeddings((p) => setBuildProgress(p))
      .then(() => {
        bump();
      })
      .catch((e) => Alert.alert('Index build failed', String(e)))
      .finally(() => {
        setBuilding(false);
        setBuildProgress(null);
        refreshCoverage();
      });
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
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Similar images index</Text>
            <Text style={styles.securityText}>
              {modelOk === false
                ? 'Embedding model failed to load on this device.'
                : `${coverage.embedded} of ${coverage.total} images indexed. New imports are indexed automatically. Pick any image and choose "Sort vault by similar" to find its closest matches.`}
            </Text>
            {building ? (
              <View style={styles.buildRow}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.buildText}>
                  {buildProgress
                    ? `Indexing ${buildProgress.done} / ${buildProgress.total}…`
                    : 'Starting…'}
                </Text>
              </View>
            ) : (
              <Pressable
                style={[styles.buildButton, coverage.embedded >= coverage.total && styles.buildButtonDone]}
                onPress={onBuildIndex}
                disabled={coverage.total === 0 || coverage.embedded >= coverage.total}
              >
                <Ionicons
                  name={coverage.embedded >= coverage.total ? 'checkmark-circle' : 'cube-outline'}
                  size={16}
                  color={coverage.embedded >= coverage.total ? colors.ok : colors.accent}
                />
                <Text
                  style={[
                    styles.buildButtonText,
                    coverage.embedded >= coverage.total && { color: colors.ok },
                  ]}
                >
                  {coverage.total === 0
                    ? 'Import images to build the index'
                    : coverage.embedded >= coverage.total
                      ? 'Index up to date'
                      : `Index ${coverage.total - coverage.embedded} remaining images`}
                </Text>
              </Pressable>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Stories</Text>
            <Text style={styles.securityText}>
              Grouping threshold — how visually similar images must be to share a story.
            </Text>
            <View style={styles.chipRow}>
              {STORY_THRESHOLDS.map(([value, label]) => {
                const active = Math.abs(storyThreshold - value) < 0.001;
                return (
                  <Pressable
                    key={label}
                    style={[styles.chip, active && styles.chipOn]}
                    onPress={() => setStoryThreshold(value)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextOn]}>
                      {label} · {value.toFixed(2)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.securityText}>Slideshow pace (seconds per image)</Text>
            <View style={styles.chipRow}>
              {STORY_PACES.map((p) => {
                const active = Math.abs(storyPace - p) < 0.001;
                return (
                  <Pressable
                    key={p}
                    style={[styles.chip, active && styles.chipOn]}
                    onPress={() => setStoryPace(p)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextOn]}>{p}s</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.securityText}>Frames per second (player + export)</Text>
            <View style={styles.chipRow}>
              {STORY_FPS.map((f) => {
                const active = storyFps === f;
                return (
                  <Pressable
                    key={f}
                    style={[styles.chip, active && styles.chipOn]}
                    onPress={() => setStoryFps(f)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextOn]}>{f}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.securityText}>Image fit</Text>
            <View style={styles.chipRow}>
              {(['contain', 'cover', 'fill'] as StoryFit[]).map((f) => {
                const active = storyFit === f;
                return (
                  <Pressable
                    key={f}
                    style={[styles.chip, active && styles.chipOn]}
                    onPress={() => setStoryFit(f)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextOn]}>{f}</Text>
                  </Pressable>
                );
              })}
            </View>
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
  buildRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  buildText: { color: colors.text, fontSize: 13 },
  buildButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  buildButtonDone: { borderColor: colors.ok },
  buildButtonText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 4 },
  actionText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  divider: { height: 1, backgroundColor: colors.line },
  footer: { color: colors.textMuted, fontSize: 11, textAlign: 'center', marginTop: 'auto', paddingBottom: spacing.lg },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: '500' },
  chipTextOn: { color: colors.accent, fontWeight: '700' },
});
