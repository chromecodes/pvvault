/* eslint-disable react-hooks/refs -- slider PanResponder callbacks read refs,
 * but only during touch events, never during render. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import { exportDiagnostics } from '@/lib/diag-log';
import { openBatteryExemption, openNotificationSettings } from '@/lib/background-keepalive';
import { applyCapturePolicy } from '@/lib/screen-capture-policy';
import * as ScreenCapture from 'expo-screen-capture';
import { BACKUP_MIME, exportVaultBackup, restoreVaultBackup } from '@/lib/backup';
import { checkForAppUpdate, downloadAndApplyAppUpdate, getUpdateStatus } from '@/lib/updates';
import {
  checkForApkUpdate,
  downloadAndInstallApk,
  getApkManifestUrl,
  getNativeVersionInfo,
  openInstallPermissionSettings,
  type ApkUpdateManifest,
} from '@/lib/apk-updates';
import { getStats, rebuildSearchIndex, type VaultStats } from '@/lib/db';
import {
  getEnhanceSettings,
  setEnhanceSetting,
  type EnhanceSettings,
} from '@/lib/upscale-queue';
import {
  MAX_COLUMNS,
  MIN_COLUMNS,
  STORY_FPS,
  useStoriesStore,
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
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextInputModal } from '@/components/TextInputModal';
import {
  colors,
  radius,
  shadow,
  spacing,
  createThemedStyles,
  THEME_PRESETS,
  type Density,
} from '@/lib/theme';
import type { VaultItem } from '@/lib/types';

export default function SettingsScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);
  const storyThreshold = useVaultStore((s) => s.storyThreshold);
  const setStoryThreshold = useVaultStore((s) => s.setStoryThreshold);
  const storyPinSimilarity = useVaultStore((s) => s.storyPinSimilarity);
  const setStoryPinSimilarity = useVaultStore((s) => s.setStoryPinSimilarity);
  const storyFps = useVaultStore((s) => s.storyFps);
  const setStoryFps = useVaultStore((s) => s.setStoryFps);
  const storyFit = useVaultStore((s) => s.storyFit);
  const setStoryFit = useVaultStore((s) => s.setStoryFit);
  const appLock = useVaultStore((s) => s.appLock);
  const setAppLock = useVaultStore((s) => s.setAppLock);
  const preventScreenCapture = useVaultStore((s) => s.preventScreenCapture);
  const [captureBusy, setCaptureBusy] = useState(false);
  const themeId = useVaultStore((s) => s.themeId);
  const setThemeId = useVaultStore((s) => s.setThemeId);
  const density = useVaultStore((s) => s.density);
  const setDensity = useVaultStore((s) => s.setDensity);
  const columns = useVaultStore((s) => s.columns);
  const setColumns = useVaultStore((s) => s.setColumns);
  const gridStyle = useVaultStore((s) => s.gridStyle);
  const setGridStyle = useVaultStore((s) => s.setGridStyle);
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
  const [passMode, setPassMode] = useState<'export' | 'restore' | null>(null);
  const [restoreUri, setRestoreUri] = useState<string | null>(null);
  const [bakBusy, setBakBusy] = useState(false);
  const [updStatus, setUpdStatus] = useState<{ enabled: boolean; runtimeVersion: string | null } | null>(null);
  const [updBusy, setUpdBusy] = useState<'check' | 'download' | null>(null);
  const [updAvailable, setUpdAvailable] = useState(false);
  const [updMessage, setUpdMessage] = useState<string | null>(null);
  const [apkVersion, setApkVersion] = useState<{ versionCode: number; versionName: string } | null>(null);
  const [apkManifest, setApkManifest] = useState<ApkUpdateManifest | null>(null);
  const [apkBusy, setApkBusy] = useState<'check' | 'download' | null>(null);
  const [apkMessage, setApkMessage] = useState<string | null>(null);
  const [apkProgress, setApkProgress] = useState<number | null>(null);
  const pendingApkUpdate = useVaultStore((s) => s.pendingApkUpdate);
  const apkUpdateUrl = useVaultStore((s) => s.apkUpdateUrl);
  const setApkUpdateUrl = useVaultStore((s) => s.setApkUpdateUrl);
  const [urlModalVisible, setUrlModalVisible] = useState(false);
  const [diagBusy, setDiagBusy] = useState<'copy' | 'share' | null>(null);
  const [diagMessage, setDiagMessage] = useState<string | null>(null);
  const [backgroundMessage, setBackgroundMessage] = useState<string | null>(null);
  const [searchRebuilding, setSearchRebuilding] = useState(false);
  const [enhance, setEnhance] = useState<EnhanceSettings | null>(null);

  useEffect(() => {
    void getEnhanceSettings().then(setEnhance);
  }, []);

  const patchEnhance = (patch: Partial<EnhanceSettings>) => {
    setEnhance((prev) => (prev ? { ...prev, ...patch } : prev));
    for (const [k, v] of Object.entries(patch)) {
      void setEnhanceSetting(k as keyof EnhanceSettings, v as string | number | boolean);
    }
  };

  const exportDiagText = async (): Promise<string> => {
    const text = await exportDiagnostics();
    return `PVVault diagnostics export\n\n${text}`;
  };

  const onCopyDiag = async () => {
    setDiagBusy('copy');
    try {
      const text = await exportDiagText();
      await Clipboard.setStringAsync(text);
      setDiagMessage(`Copied ${text.split('\n').length - 2} log lines to clipboard`);
    } catch (e) {
      setDiagMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setDiagBusy(null);
    }
  };

  const onShareDiag = async () => {
    setDiagBusy('share');
    try {
      const text = await exportDiagText();
      const file = new File(Paths.cache, 'pvvault-diag.log');
      await file.write(text);
      await Sharing.shareAsync(file.uri, {
        mimeType: 'text/plain',
        dialogTitle: 'PVVault diagnostics log',
      });
    } catch (e) {
      setDiagMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setDiagBusy(null);
    }
  };

  const onBatteryExemption = async () => {
    const result = await openBatteryExemption();
    if (!result) {
      setBackgroundMessage('Available in Android builds with the background service.');
    } else if (result.exempt) {
      setBackgroundMessage('PVVault is already exempt from battery optimization.');
    } else {
      setBackgroundMessage('Choose "Allow" / "Unrestricted" for PVVault in the system dialog.');
    }
  };

  const onNotificationSettings = async () => {
    const opened = await openNotificationSettings();
    setBackgroundMessage(
      opened
        ? 'Allow notifications for PVVault so background progress stays visible.'
        : 'Available in Android builds with the background service.'
    );
  };

  // 1.2.7: capture protection. Native first, persist after — a failed native
  // call must never store a less-secure value. ON applies immediately; OFF
  // confirms every time (handled by the caller).
  const setCaptureProtection = async (protect: boolean) => {
    if (captureBusy) return;
    setCaptureBusy(true);
    try {
      const result = await applyCapturePolicy(!protect, ScreenCapture);
      if (!result.ok) {
        Alert.alert(
          'Capture setting failed',
          protect
            ? 'Screenshot protection could not be applied. Protection stays on.'
            : 'Capture could not be enabled. Protection stays on.'
        );
        return;
      }
      useVaultStore.getState().setPreventScreenCapture(protect);
    } finally {
      setCaptureBusy(false);
    }
  };

  const onPreventCaptureToggle = (want: boolean) => {
    if (captureBusy) return;
    if (want) {
      void setCaptureProtection(true);
      return;
    }
    Alert.alert(
      'Allow screenshots and recordings?',
      'Other apps and people with access to this device may capture vault media. Your recents preview will also become visible.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Allow capture', style: 'destructive', onPress: () => void setCaptureProtection(false) },
      ]
    );
  };

  const refreshCoverage = () => {
    void embeddingCoverage().then(setCoverage);
  };

  useEffect(() => {
    refreshCoverage();
    void isModelReady().then(setModelOk);
    void getUpdateStatus().then(setUpdStatus);
    void getNativeVersionInfo().then(setApkVersion);
  }, []);

  // Adopt a manifest found by the launch-time check in _layout.tsx once.
  useEffect(() => {
    if (!pendingApkUpdate) return;
    const id = setTimeout(() => {
      setApkManifest(pendingApkUpdate);
      setApkMessage(
        `Version ${pendingApkUpdate.versionName} (${pendingApkUpdate.versionCode}) is available.`
      );
      useVaultStore.setState({ pendingApkUpdate: null });
    }, 0);
    return () => clearTimeout(id);
  }, [pendingApkUpdate]);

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

  const onRestorePick = async () => {
    try {
      const picked = await File.pickFileAsync();
      if (picked.canceled || !picked.result) return;
      setRestoreUri(picked.result.uri);
      setPassMode('restore');
    } catch (e) {
      Alert.alert('Restore failed', String(e instanceof Error ? e.message : e));
    }
  };

  const onPassphrase = (pass: string) => {
    const mode = passMode;
    setPassMode(null);
    void (async () => {
      setBakBusy(true);
      try {
        if (mode === 'export') {
          const uri = await exportVaultBackup(pass);
          if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(uri, { mimeType: BACKUP_MIME, dialogTitle: 'Save vault backup' });
          } else {
            Alert.alert('Backup created', uri);
          }
        } else if (mode === 'restore' && restoreUri) {
          const n = await restoreVaultBackup(restoreUri, pass);
          // Embeddings are not in backups, so the persisted build was cleared;
          // drop the in-memory copy too and let the next focus do one full build.
          useStoriesStore.getState().reset();
          bump();
          Alert.alert('Restore complete', `${n} item${n === 1 ? '' : 's'} restored.`);
        }
      } catch (e) {
        Alert.alert(
          mode === 'export' ? 'Export failed' : 'Restore failed',
          String(e instanceof Error ? e.message : e)
        );
      } finally {
        setBakBusy(false);
        setRestoreUri(null);
      }
    })();
  };

  const onCheckUpdate = async () => {
    if (updBusy) return;
    setUpdBusy('check');
    setUpdMessage(null);
    try {
      const result = await checkForAppUpdate();
      setUpdAvailable(result.available);
      setUpdMessage(result.message);
    } catch (e) {
      setUpdMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setUpdBusy(null);
    }
  };

  const onApplyUpdate = async () => {
    if (updBusy) return;
    setUpdBusy('download');
    setUpdMessage('Downloading update…');
    try {
      await downloadAndApplyAppUpdate();
    } catch (e) {
      setUpdBusy(null);
      setUpdMessage(String(e instanceof Error ? e.message : e));
    }
  };

  const onCheckApk = async () => {
    if (apkBusy) return;
    setApkBusy('check');
    setApkMessage(null);
    setApkManifest(null);
    try {
      const result = await checkForApkUpdate();
      setApkManifest(result.available ? result.manifest : null);
      setApkMessage(result.message);
    } catch (e) {
      setApkMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setApkBusy(null);
    }
  };

  const onOpenInstallPermission = async () => {
    try {
      await openInstallPermissionSettings();
    } catch (e) {
      setApkMessage(String(e instanceof Error ? e.message : e));
    }
  };

  const onInstallApk = async () => {
    if (!apkManifest || apkBusy) return;
    setApkBusy('download');
    setApkProgress(null);
    setApkMessage('Downloading APK…');
    try {
      await downloadAndInstallApk(apkManifest, setApkProgress);
      setApkMessage('Opening Android installer…');
    } catch (e) {
      setApkMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setApkBusy(null);
    }
  };

  const onWipeVault = () => {
    Alert.alert(
      'Delete entire vault?',
      'Every file and all metadata will be permanently destroyed. This cannot be undone.',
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
                      const { listItems, clearAllItems } = await import('@/lib/db');
                      const all: VaultItem[] = [
                        ...(await listItems('image', 'dateAdded', 'desc')),
                        ...(await listItems('video', 'dateAdded', 'desc')),
                      ];
                      await deleteItemFiles(all);
                      await clearAllItems();
                      await wipeVault();
                      useStoriesStore.getState().reset();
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

  const totalItems = stats ? stats.images + stats.videos : 0;
  const indexPct = coverage.total > 0 ? Math.min(1, coverage.embedded / coverage.total) : 0;
  const indexDone = coverage.total > 0 && coverage.embedded >= coverage.total;

  return (
    <View style={styles.safe}>
      <ScreenHeader title="Settings" subtitle="Preferences, index & security" />

      {busy ? (
        <View style={styles.busyWrap}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.busyText}>Working…</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Hero summary */}
          <View style={styles.hero}>
            <View style={styles.heroIcon}>
              <Ionicons name="shield-checkmark" size={26} color={colors.accent} />
            </View>
            <View style={styles.heroBody}>
              <Text style={styles.heroTitle}>Protected vault</Text>
              <Text style={styles.heroSub}>
                {totalItems} item{totalItems === 1 ? '' : 's'} · {formatBytes(vaultBytes)}
              </Text>
            </View>
            <View style={styles.heroBadge}>
              <Ionicons name="lock-closed" size={11} color={colors.ok} />
              <Text style={styles.heroBadgeText}>On-device</Text>
            </View>
          </View>

          {/* Stats tiles */}
          <View style={styles.tileRow}>
            <StatTile
              icon="images-outline"
              label="Images"
              value={stats ? String(stats.images) : '…'}
              sub={stats ? formatBytes(stats.imageBytes) : ''}
            />
            <StatTile
              icon="videocam-outline"
              label="Videos"
              value={stats ? String(stats.videos) : '…'}
              sub={stats ? formatBytes(stats.videoBytes) : ''}
            />
            <StatTile
              icon="save-outline"
              label="On disk"
              value={formatBytes(vaultBytes)}
              sub="incl. queued"
            />
          </View>

          {/* Appearance */}
          <Section title="Appearance" icon="color-palette-outline">
            <SettingField label="Theme" hint="Pick an accent and surface palette. Changes apply instantly.">
              <View style={styles.themeGrid}>
                {THEME_PRESETS.map((preset) => {
                  const active = preset.id === themeId;
                  return (
                    <Pressable
                      key={preset.id}
                      style={[styles.themeCard, active && styles.themeCardActive]}
                      onPress={() => setThemeId(preset.id)}
                    >
                      <View style={[styles.themePreview, { backgroundColor: preset.palette.bg }]}>
                        <View style={[styles.themeSwatch, { backgroundColor: preset.palette.accent }]} />
                        <View style={[styles.themeSwatchAlt, { backgroundColor: preset.palette.surfaceElevated }]} />
                        {active ? (
                          <View style={[styles.themeCheck, { backgroundColor: preset.palette.accent }]}>
                            <Ionicons name="checkmark" size={12} color={preset.palette.bg} />
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.themeName, active && styles.themeNameActive]}>
                        {preset.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </SettingField>

            <Divider />

            <SettingField label="Layout density" hint="Compact tightens spacing across the app.">
              <ChipRow
                options={([
                  ['cozy', 'Cozy'],
                  ['compact', 'Compact'],
                ] as [Density, string][]).map(([value, label]) => ({ value, label }))}
                value={density}
                onChange={setDensity}
                compare={(a, b) => a === b}
              />
            </SettingField>

            <Divider />

            <View style={styles.gridSettingRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Grid columns</Text>
                <Text style={styles.fieldHint}>Default number of columns in the gallery.</Text>
              </View>
              <View style={styles.stepper}>
                <Pressable
                  hitSlop={8}
                  style={styles.stepperBtn}
                  onPress={() => setColumns(columns - 1)}
                  disabled={columns <= MIN_COLUMNS}
                >
                  <Ionicons
                    name="remove"
                    size={17}
                    color={columns <= MIN_COLUMNS ? colors.textFaint : colors.text}
                  />
                </Pressable>
                <Text style={styles.stepperValue}>{columns}</Text>
                <Pressable
                  hitSlop={8}
                  style={styles.stepperBtn}
                  onPress={() => setColumns(columns + 1)}
                  disabled={columns >= MAX_COLUMNS}
                >
                  <Ionicons
                    name="add"
                    size={17}
                    color={columns >= MAX_COLUMNS ? colors.textFaint : colors.text}
                  />
                </Pressable>
              </View>
            </View>

            <SettingField label="Grid shape" hint="Free keeps original aspect ratios.">
              <ChipRow
                options={([
                  ['masonry', 'Free'],
                  ['square', 'Square'],
                  ['portrait', 'Portrait'],
                  ['landscape', 'Landscape'],
                ] as const).map(([value, label]) => ({ value, label }))}
                value={gridStyle}
                onChange={setGridStyle}
                compare={(a, b) => a === b}
              />
            </SettingField>
          </Section>

          {/* Similar images index */}
          <Section title="Similar images index" icon="sparkles-outline">
            <Text style={styles.sectionText}>
              {modelOk === false
                ? 'The embedding model failed to load on this device.'
                : 'Every image gets an on-device embedding so the app can group stories and find visually similar shots. New imports are indexed automatically.'}
            </Text>

            <View style={styles.progressHead}>
              <Text style={styles.progressLabel}>Indexed</Text>
              <Text style={styles.progressValue}>
                {coverage.embedded} / {coverage.total}
              </Text>
            </View>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.round(indexPct * 100)}%` },
                  indexDone && { backgroundColor: colors.ok },
                ]}
              />
            </View>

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
                style={[styles.primaryBtn, indexDone && styles.primaryBtnDone]}
                onPress={onBuildIndex}
                disabled={coverage.total === 0 || indexDone}
              >
                <Ionicons
                  name={indexDone ? 'checkmark-circle' : 'cube-outline'}
                  size={16}
                  color={indexDone ? colors.ok : '#fff'}
                />
                <Text style={[styles.primaryBtnText, indexDone && { color: colors.ok }]}>
                  {coverage.total === 0
                    ? 'Import images to build the index'
                    : indexDone
                      ? 'Index up to date'
                      : `Index ${coverage.total - coverage.embedded} remaining`}
                </Text>
              </Pressable>
            )}
          </Section>

          {/* Stories */}
          <Section title="Search index" icon="search-outline">
            <Text style={styles.sectionText}>
              {'In-vault search runs on a small FTS index built from filenames, folders and metadata. It stays in sync automatically; a rebuild re-derives it from the vault if anything drifts.'}
            </Text>
            {searchRebuilding ? (
              <View style={styles.buildRow}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.buildText}>Rebuilding search index…</Text>
              </View>
            ) : (
              <Pressable
                style={styles.secondaryBtn}
                onPress={async () => {
                  setSearchRebuilding(true);
                  try {
                    await rebuildSearchIndex();
                  } finally {
                    setSearchRebuilding(false);
                  }
                }}
              >
                <Ionicons name="refresh-outline" size={16} color={colors.text} />
                <Text style={styles.secondaryBtnText}>Rebuild search index</Text>
              </Pressable>
            )}
          </Section>

          <Section title="Stories" icon="film-outline">
            <SettingField
              label="Grouping threshold"
              hint="How visually similar images must be to share a story."
            >
              <SimilarityValue value={storyThreshold} />
              <SimilaritySlider
                value={storyThreshold}
                min={0.55}
                max={0.98}
                step={0.01}
                onChange={setStoryThreshold}
              />
            </SettingField>

            <Divider />

            <SettingField
              label="Reference similarity"
              hint="How close a frame must be to a reference to be grouped with it."
            >
              <SimilarityValue value={storyPinSimilarity} />
              <SimilaritySlider
                value={storyPinSimilarity}
                min={0.7}
                max={0.99}
                step={0.01}
                onChange={setStoryPinSimilarity}
              />
            </SettingField>

            <Divider />

            <SettingField
              label="Playback speed"
              hint="Images per second. Stories encode as real video; the encoder caps output at 60."
            >
              <ChipRow
                options={STORY_FPS.map((f) => ({ value: f, label: String(f) }))}
                value={storyFps}
                onChange={setStoryFps}
              />
            </SettingField>

            <Divider />

            <SettingField label="Image fit" hint="Applied when a story video is built.">
              <ChipRow
                options={(['contain', 'cover', 'fill'] as StoryFit[]).map((f) => ({
                  value: f,
                  label: f[0].toUpperCase() + f.slice(1),
                }))}
                value={storyFit}
                onChange={setStoryFit}
                compare={(a, b) => a === b}
              />
            </SettingField>
          </Section>

          {/* Enhance (v1.2 batch upscaling) */}
          <Section title="Enhance" icon="color-wand-outline">
            {enhance ? (
              <>
                <SettingField
                  label="Run window"
                  hint="Progresses while the app is open; the window decides when."
                >
                  <ChipRow
                    options={[
                      { value: 'anytime' as const, label: 'Anytime' },
                      { value: 'night' as const, label: 'Night' },
                    ]}
                    value={enhance.windowMode}
                    onChange={(v) => patchEnhance({ windowMode: v })}
                    compare={(a, b) => a === b}
                  />
                </SettingField>
                {enhance.windowMode === 'night' ? (
                  <>
                    <SettingField label="Window start">
                      <ChipRow
                        options={[0, 120, 180, 300].map((m) => ({
                          value: m,
                          label: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
                        }))}
                        value={enhance.windowStart}
                        onChange={(v) => patchEnhance({ windowStart: v })}
                      />
                    </SettingField>
                    <SettingField label="Window end">
                      <ChipRow
                        options={[240, 300, 360, 480].map((m) => ({
                          value: m,
                          label: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
                        }))}
                        value={enhance.windowEnd}
                        onChange={(v) => patchEnhance({ windowEnd: v })}
                      />
                    </SettingField>
                  </>
                ) : null}
                <Divider />
                <View style={styles.lockRow}>
                  <Text style={[styles.lockLabel, { flex: 1 }]} numberOfLines={2}>
                    Auto-queue small images after import
                  </Text>
                  <Switch
                    value={enhance.autoEnqueue}
                    onValueChange={(v) => patchEnhance({ autoEnqueue: v })}
                    trackColor={{ true: colors.accent, false: colors.line }}
                    thumbColor="#fff"
                  />
                </View>
                <Pressable
                  style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
                  onPress={() => router.push('/enhance-queue')}
                >
                  <View style={styles.baRow}>
                    <Ionicons name="list-circle-outline" size={18} color={colors.accent} />
                    <View style={styles.baBody}>
                      <Text style={styles.baTitle}>Enhance queue</Text>
                      <Text style={styles.baSub}>Per-job status, tile progress, cancel</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                  </View>
                </Pressable>
              </>
            ) : null}
          </Section>

          {/* Security */}
          <Section title="Security" icon="shield-half-outline">
            <View style={styles.lockRow}>
              <Ionicons name="lock-closed-outline" size={16} color={colors.textMuted} />
              <Text style={styles.lockLabel}>Require unlock on launch & return</Text>
              <Switch
                value={appLock}
                onValueChange={setAppLock}
                trackColor={{ true: colors.accent, false: colors.line }}
                thumbColor="#fff"
              />
            </View>
            <View style={styles.lockRow}>
              <Ionicons name="eye-off-outline" size={16} color={colors.textMuted} />
              <View style={styles.captureBody}>
                <Text style={styles.lockLabel}>Prevent screenshots & recording</Text>
                <Text style={styles.captureSub}>
                  {preventScreenCapture
                    ? 'Screenshots, screen recordings and recents previews are blocked.'
                    : 'Vault content can appear in screenshots, recordings and recents.'}
                </Text>
              </View>
              {captureBusy ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <Switch
                  value={preventScreenCapture}
                  onValueChange={onPreventCaptureToggle}
                  trackColor={{ true: colors.accent, false: colors.line }}
                  thumbColor="#fff"
                />
              )}
            </View>
            <SecurityRow icon="shield-checkmark-outline" text="Files stay in the app's private sandbox" />
            <SecurityRow icon="lock-closed-outline" text="Metadata database encrypted (SQLCipher)" />
            <SecurityRow icon="cloud-offline-outline" text="Android auto-backup disabled" />
            <CaptureSecurityRow protectedOn={preventScreenCapture} />
            <SecurityRow icon="finger-print-outline" text="App lock with PIN / biometrics" />
          </Section>

          {/* Backup */}
          <Section title="Backup" icon="cloud-upload-outline">
            <Pressable style={styles.baRow} onPress={() => setPassMode('export')} disabled={bakBusy}>
              <Ionicons name="cloud-upload-outline" size={18} color={colors.accent} />
              <View style={styles.baBody}>
                <Text style={styles.baTitle}>Export encrypted backup</Text>
                <Text style={styles.baSub}>Passphrase-protected .pvvault file</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
            <Pressable style={styles.baRow} onPress={() => void onRestorePick()} disabled={bakBusy}>
              <Ionicons name="cloud-download-outline" size={18} color={colors.accent} />
              <View style={styles.baBody}>
                <Text style={styles.baTitle}>Restore from backup</Text>
                <Text style={styles.baSub}>Merge items, folders and settings</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
            <Text style={styles.baNote}>
              The passphrase encrypts the file (AES-256-GCM). Keep it safe — without it the backup
              cannot be restored.
            </Text>
          </Section>

          {/* Updates */}
          <Section title="App updates" icon="cloud-download-outline">
            <View style={styles.updateMeta}>
              <Text style={styles.updateVersion}>
                {`PVVault v${apkVersion?.versionName ?? Constants.expoConfig?.version ?? '—'}`}
              </Text>
              {updStatus?.runtimeVersion ? (
                <Text style={styles.updateRuntime}>Runtime {updStatus.runtimeVersion}</Text>
              ) : null}
            </View>
            <Text style={styles.sectionText}>
              {updStatus?.enabled
                ? 'Download JavaScript and asset updates over the air. Native changes still require a new build.'
                : 'OTA updates are not configured for this build. Run eas update:configure and rebuild to enable them.'}
            </Text>
            {updMessage ? <Text style={styles.updateMessage}>{updMessage}</Text> : null}
            <View style={styles.updateActions}>
              <Pressable
                style={[styles.secondaryBtn, updBusy !== null && styles.optionDisabled]}
                onPress={() => void onCheckUpdate()}
                disabled={updBusy !== null || !updStatus?.enabled}
              >
                {updBusy === 'check' ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons name="refresh-outline" size={16} color={colors.accent} />
                )}
                <Text style={styles.secondaryBtnText}>
                  {updBusy === 'check' ? 'Checking…' : 'Check for updates'}
                </Text>
              </Pressable>
              {updAvailable ? (
                <Pressable
                  style={[styles.primaryBtn, updBusy !== null && styles.optionDisabled]}
                  onPress={() => void onApplyUpdate()}
                  disabled={updBusy !== null}
                >
                  {updBusy === 'download' ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="download-outline" size={16} color="#fff" />
                  )}
                  <Text style={styles.primaryBtnText}>
                    {updBusy === 'download' ? 'Downloading…' : 'Download & restart'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </Section>

          <Section title="Standalone APK" icon="phone-portrait-outline">
            <View style={styles.updateMeta}>
              <Text style={styles.updateVersion}>
                {apkVersion ? `v${apkVersion.versionName} (${apkVersion.versionCode})` : 'Current APK'}
              </Text>
              {apkManifest?.mandatory ? <Text style={styles.updateRequired}>Required</Text> : null}
            </View>
            <Text style={styles.sectionText}>
              {getApkManifestUrl()
                ? 'Download a signed standalone APK from your update server and install it through Android. The APK must use the same signing key.'
                : 'Set an update server URL below (or extra.updateManifestUrl in app.json) to enable standalone APK updates.'}
            </Text>
            <Pressable
              style={styles.updateUrlRow}
              onPress={() => setUrlModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Edit update server URL"
            >
              <Ionicons name="server-outline" size={14} color={colors.accent} />
              <Text style={styles.updateRuntime} numberOfLines={1}>
                {apkUpdateUrl || getApkManifestUrl() || 'Set update server URL…'}
              </Text>
              <Ionicons name="pencil" size={13} color={colors.textMuted} />
            </Pressable>
            {apkMessage ? <Text style={styles.updateMessage}>{apkMessage}</Text> : null}
            {apkProgress !== null && apkBusy === 'download' ? (
              <Text style={styles.updateRuntime}>{Math.round(apkProgress * 100)}% downloaded</Text>
            ) : null}
            {apkManifest?.notes ? <Text style={styles.updateNotes}>{apkManifest.notes}</Text> : null}
            <View style={styles.updateActions}>
              <Pressable
                style={[styles.secondaryBtn, apkBusy !== null && styles.optionDisabled]}
                onPress={() => void onCheckApk()}
                disabled={apkBusy !== null || !getApkManifestUrl()}
              >
                {apkBusy === 'check' ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons name="refresh-outline" size={16} color={colors.accent} />
                )}
                <Text style={styles.secondaryBtnText}>
                  {apkBusy === 'check' ? 'Checking…' : 'Check APK update'}
                </Text>
              </Pressable>
              {apkManifest ? (
                <Pressable
                  style={[styles.primaryBtn, apkBusy !== null && styles.optionDisabled]}
                  onPress={() => void onInstallApk()}
                  disabled={apkBusy !== null}
                >
                  {apkBusy === 'download' ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="download-outline" size={16} color="#fff" />
                  )}
                  <Text style={styles.primaryBtnText}>
                    {apkBusy === 'download' ? 'Downloading…' : 'Download & install'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Pressable
              style={styles.updateUrlRow}
              onPress={() => void onOpenInstallPermission()}
              accessibilityRole="button"
              accessibilityLabel="Allow installing unknown apps"
            >
              <Ionicons name="shield-checkmark-outline" size={14} color={colors.textMuted} />
              <Text style={styles.updateRuntime}>Allow installing unknown apps…</Text>
            </Pressable>
          </Section>

          <Section title="Background work" icon="notifications-outline">
            <Text style={styles.sectionText}>
              Imports, indexing, story building and enhancing keep running in the background
              behind a persistent notification. Some manufacturers stop it anyway — exempt
              PVVault from battery optimization if long jobs stall screen-off, and allow
              notifications so progress stays visible.
            </Text>
            {backgroundMessage ? <Text style={styles.updateMessage}>{backgroundMessage}</Text> : null}
            <View style={styles.updateActions}>
              <Pressable style={styles.secondaryBtn} onPress={() => void onBatteryExemption()}>
                <Ionicons name="battery-charging-outline" size={16} color={colors.accent} />
                <Text style={styles.secondaryBtnText}>Battery exemption</Text>
              </Pressable>
              <Pressable style={styles.secondaryBtn} onPress={() => void onNotificationSettings()}>
                <Ionicons name="notifications-outline" size={16} color={colors.accent} />
                <Text style={styles.secondaryBtnText}>Notifications</Text>
              </Pressable>
            </View>
          </Section>

          <Section title="Diagnostics" icon="terminal-outline">
            <Text style={styles.sectionText}>
              A rolling activity log of screens, loads, imports, timers and errors — kept on this
              device only. Share it after a gray screen or crash so the cause can be traced.
            </Text>
            {diagMessage ? <Text style={styles.updateMessage}>{diagMessage}</Text> : null}
            <View style={styles.updateActions}>
              <Pressable
                style={[styles.secondaryBtn, diagBusy !== null && styles.optionDisabled]}
                onPress={() => void onCopyDiag()}
                disabled={diagBusy !== null}
              >
                {diagBusy === 'copy' ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons name="copy-outline" size={16} color={colors.accent} />
                )}
                <Text style={styles.secondaryBtnText}>Copy log</Text>
              </Pressable>
              <Pressable
                style={[styles.secondaryBtn, diagBusy !== null && styles.optionDisabled]}
                onPress={() => void onShareDiag()}
                disabled={diagBusy !== null}
              >
                {diagBusy === 'share' ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons name="share-outline" size={16} color={colors.accent} />
                )}
                <Text style={styles.secondaryBtnText}>Share log file</Text>
              </Pressable>
            </View>
          </Section>

          {/* Danger zone */}
          <Pressable
            style={({ pressed }) => [styles.danger, pressed && { opacity: 0.85 }]}
            onPress={onWipeVault}
          >
            <View style={styles.dangerIcon}>
              <Ionicons name="warning-outline" size={20} color={colors.danger} />
            </View>
            <View style={styles.dangerBody}>
              <Text style={styles.dangerTitle}>Delete entire vault</Text>
              <Text style={styles.dangerSub}>Permanently removes every file and all metadata</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.danger} />
          </Pressable>

          <Text style={styles.footer}>
            {`PVVault v${apkVersion?.versionName ?? Constants.expoConfig?.version ?? '—'} · on-device only`}
          </Text>
        </ScrollView>
      )}

      {passMode ? (
        <TextInputModal
          title={passMode === 'export' ? 'Set a backup passphrase' : 'Enter backup passphrase'}
          description="Used to encrypt / decrypt the backup. It cannot be recovered if lost."
          placeholder="Passphrase"
          secure
          submitLabel={passMode === 'export' ? 'Export' : 'Restore'}
          onClose={() => {
            setPassMode(null);
            setRestoreUri(null);
          }}
          onSubmit={onPassphrase}
        />
      ) : null}
      {urlModalVisible ? (
        <TextInputModal
          title="Update server URL"
          description="HTTPS URL of update.json, or plain HTTP on your LAN/Tailscale. Saved in the encrypted vault DB."
          placeholder="https://host.ts.net/pvvault/update.json"
          submitLabel="Save"
          onClose={() => setUrlModalVisible(false)}
          onSubmit={(url) => {
            setApkUpdateUrl(url);
            setApkMessage('Update server saved. Tap "Check APK update" to use it.');
          }}
        />
      ) : null}
    </View>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Ionicons name={icon} size={15} color={colors.accent} />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function SettingField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

function ChipRow<T extends string | number>({
  options,
  value,
  onChange,
  compare = (a, b) => Math.abs((a as number) - (b as number)) < 0.001,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  compare?: (a: T, b: T) => boolean;
}) {
  return (
    <View style={styles.chipRow}>
      {options.map((o) => {
        const active = compare(value, o.value);
        return (
          <Pressable
            key={String(o.value)}
            style={[styles.chip, active && styles.chipOn]}
            onPress={() => onChange(o.value)}
          >
            <Text style={[styles.chipText, active && styles.chipTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function similarityLabel(v: number): string {
  if (v < 0.76) return 'Loose';
  if (v < 0.85) return 'Balanced';
  if (v < 0.93) return 'Tight';
  return 'Very tight';
}

function SimilarityValue({ value }: { value: number }) {
  return (
    <View style={styles.sliderValueRow}>
      <Text style={styles.sliderValue}>{value.toFixed(2)}</Text>
      <View style={styles.sliderTag}>
        <Text style={styles.sliderTagText}>{similarityLabel(value)}</Text>
      </View>
    </View>
  );
}

/**
 * Lightweight value slider built on PanResponder (no extra dependency). The
 * whole track is draggable and snaps to `step`.
 */
function SimilaritySlider({
  value,
  min,
  max,
  step,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  const widthRef = useRef(0);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const setFromX = useCallback(
    (x: number) => {
      const w = widthRef.current;
      if (w <= 0) return;
      const ratio = Math.max(0, Math.min(1, x / w));
      const raw = min + ratio * (max - min);
      const snapped = Math.round((raw - min) / step) * step + min;
      onChangeRef.current(Number(Math.max(min, Math.min(max, snapped)).toFixed(3)));
    },
    [min, max, step]
  );

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => setFromX(e.nativeEvent.locationX),
        onPanResponderMove: (e) => setFromX(e.nativeEvent.locationX),
        onPanResponderTerminationRequest: () => false,
      }),
    [setFromX]
  );

  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));

  return (
    <View style={styles.sliderBlock}>
      <View
        style={styles.slider}
        onLayout={(e) => {
          widthRef.current = e.nativeEvent.layout.width;
        }}
        {...responder.panHandlers}
      >
        <View style={styles.sliderRail} />
        <View style={[styles.sliderFill, { width: `${ratio * 100}%` }]} />
        <View style={[styles.sliderThumb, { left: `${ratio * 100}%` }]} />
      </View>
      <View style={styles.sliderScale}>
        <Text style={styles.sliderScaleText}>{min.toFixed(2)}</Text>
        <Text style={styles.sliderScaleText}>{max.toFixed(2)}</Text>
      </View>
    </View>
  );
}

function StatTile({
  icon,
  label,
  value,
  sub,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <View style={styles.tile}>
      <View style={styles.tileIcon}>
        <Ionicons name={icon} size={16} color={colors.accent} />
      </View>
      <Text numberOfLines={1} style={styles.tileValue}>
        {value}
      </Text>
      <Text style={styles.tileLabel}>{label}</Text>
      {sub ? (
        <Text numberOfLines={1} style={styles.tileSub}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

function SecurityRow({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.securityRow}>
      <View style={styles.securityCheck}>
        <Ionicons name="checkmark" size={12} color={colors.ok} />
      </View>
      <Ionicons name={icon} size={16} color={colors.textMuted} />
      <Text style={styles.securityRowText}>{text}</Text>
    </View>
  );
}

/** Truthful capture row: green check when protected, open eye + warning when not. */
function CaptureSecurityRow({ protectedOn }: { protectedOn: boolean }) {
  return (
    <View style={styles.securityRow}>
      {protectedOn ? (
        <View style={styles.securityCheck}>
          <Ionicons name="checkmark" size={12} color={colors.ok} />
        </View>
      ) : (
        <View style={styles.securityCheckWarn}>
          <Ionicons name="alert" size={11} color={colors.danger} />
        </View>
      )}
      <Ionicons name={protectedOn ? 'eye-off-outline' : 'eye-outline'} size={16} color={colors.textMuted} />
      <Text style={styles.securityRowText}>
        {protectedOn
          ? 'Screenshots and recents preview blocked'
          : 'Screenshots and recents preview allowed'}
      </Text>
    </View>
  );
}

const Divider = () => <View style={styles.divider} />;

const styles = createThemedStyles({
  safe: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1 },
  bodyContent: { paddingHorizontal: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  busyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  busyText: { color: colors.textMuted, fontSize: 13 },

  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.lg,
    ...shadow.card,
  },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBody: { flex: 1, gap: 2 },
  heroTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  heroSub: { color: colors.textMuted, fontSize: 13 },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(74,222,128,0.12)',
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  heroBadgeText: { color: colors.ok, fontSize: 10, fontWeight: '800' },

  tileRow: { flexDirection: 'row', gap: spacing.sm },
  tile: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: 2,
  },
  tileIcon: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  tileValue: { color: colors.text, fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tileLabel: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  tileSub: { color: colors.textFaint, fontSize: 10, marginTop: 1 },

  section: { gap: spacing.sm },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.xs },
  sectionTitle: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    ...shadow.card,
  },
  sectionText: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },

  progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { color: colors.text, fontSize: 13, fontWeight: '600' },
  progressValue: {
    color: colors.textMuted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: colors.accent },

  buildRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  buildText: { color: colors.text, fontSize: 13 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: 11,
  },
  primaryBtnDone: { backgroundColor: 'rgba(74,222,128,0.12)' },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  field: { gap: 6 },
  fieldLabel: { color: colors.text, fontSize: 14, fontWeight: '600' },
  fieldHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  divider: { height: 1, backgroundColor: colors.lineSoft, marginVertical: spacing.xs },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.xs },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceAlt,
  },
  chipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  chipTextOn: { color: colors.accentBright, fontWeight: '700' },

  themeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  themeCard: {
    width: '30%',
    minWidth: 88,
    flexGrow: 1,
    gap: 6,
  },
  themeCardActive: { opacity: 1 },
  themePreview: {
    height: 58,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  themeSwatch: {
    position: 'absolute',
    left: 12,
    top: 12,
    width: 26,
    height: 26,
    borderRadius: 8,
  },
  themeSwatchAlt: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 30,
    height: 18,
    borderRadius: 6,
  },
  themeCheck: {
    position: 'absolute',
    right: 6,
    top: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeName: { color: colors.textMuted, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  themeNameActive: { color: colors.accentBright, fontWeight: '700' },
  gridSettingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    minWidth: 22,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },

  sliderValueRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  sliderValue: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  sliderTag: {
    backgroundColor: colors.accentDim,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  sliderTagText: { color: colors.accentBright, fontSize: 11, fontWeight: '700' },
  sliderBlock: { marginTop: spacing.xs },
  slider: { height: 40, justifyContent: 'center' },
  sliderRail: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceAlt,
  },
  sliderFill: { position: 'absolute', left: 0, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  sliderThumb: {
    position: 'absolute',
    top: 9,
    width: 22,
    height: 22,
    marginLeft: -11,
    borderRadius: 11,
    backgroundColor: '#fff',
    borderWidth: 2,
    borderColor: colors.accent,
  },
  sliderScale: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  sliderScaleText: { color: colors.textFaint, fontSize: 10, fontVariant: ['tabular-nums'] },

  updateMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  updateUrlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  updateVersion: { color: colors.text, fontSize: 14, fontWeight: '700' },
  updateRuntime: { color: colors.textMuted, fontSize: 12 },
  updateMessage: { color: colors.accentBright, fontSize: 13, fontWeight: '600' },
  updateRequired: { color: colors.danger, fontSize: 12, fontWeight: '700' },
  updateNotes: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  updateActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  secondaryBtnText: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  optionDisabled: { opacity: 0.5 },
  baRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 },
  baBody: { flex: 1, gap: 2 },
  baTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  baSub: { color: colors.textMuted, fontSize: 12 },
  baNote: { color: colors.textFaint, fontSize: 11, lineHeight: 16, marginTop: spacing.xs },
  lockRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lockLabel: { color: colors.text, fontSize: 13, flex: 1 },
  securityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  securityCheck: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(74,222,128,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  securityCheckWarn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(248,113,113,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captureBody: { flex: 1, gap: 2 },
  captureSub: { color: colors.textMuted, fontSize: 11, lineHeight: 15 },
  securityRowText: { color: colors.text, fontSize: 13, flex: 1 },

  danger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.dangerDim,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(248,113,113,0.35)',
    padding: spacing.lg,
  },
  dangerIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: 'rgba(248,113,113,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBody: { flex: 1, gap: 2 },
  dangerTitle: { color: colors.danger, fontSize: 15, fontWeight: '700' },
  dangerSub: { color: colors.textMuted, fontSize: 12 },

  footer: {
    color: colors.textFaint,
    fontSize: 11,
    textAlign: 'center',
    marginTop: spacing.xs,
    paddingBottom: spacing.lg,
  },
});
