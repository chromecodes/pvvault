import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { backfillEmbeddings, embeddingCoverage, isModelReady, type BackfillProgress } from '@/lib/embeddings';
import { rebuildSearchIndex } from '@/lib/db';
import { STORY_FPS, useVaultStore, type StoryFit } from '@/lib/store';
import { colors } from '@/lib/theme';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { ChipRow, Divider, SettingField, SettingsGroup, SimilaritySlider, SimilarityValue } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function LibrarySettings() {
  const bump = useVaultStore((state) => state.bump);
  const storyThreshold = useVaultStore((state) => state.storyThreshold);
  const setStoryThreshold = useVaultStore((state) => state.setStoryThreshold);
  const storyPinSimilarity = useVaultStore((state) => state.storyPinSimilarity);
  const setStoryPinSimilarity = useVaultStore((state) => state.setStoryPinSimilarity);
  const storyFps = useVaultStore((state) => state.storyFps);
  const setStoryFps = useVaultStore((state) => state.setStoryFps);
  const storyFit = useVaultStore((state) => state.storyFit);
  const setStoryFit = useVaultStore((state) => state.setStoryFit);
  const [coverage, setCoverage] = useState({ embedded: 0, total: 0 });
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState<BackfillProgress | null>(null);
  const [modelOk, setModelOk] = useState<boolean | null>(null);
  const [searchRebuilding, setSearchRebuilding] = useState(false);

  const refreshCoverage = useCallback(() => {
    void embeddingCoverage().then(setCoverage);
  }, []);

  useEffect(() => {
    refreshCoverage();
    void isModelReady().then(setModelOk);
  }, [refreshCoverage]);

  const onBuildIndex = () => {
    if (building) return;
    setBuilding(true);
    setBuildProgress(null);
    void backfillEmbeddings((progress) => setBuildProgress(progress))
      .then(() => bump())
      .catch((error) => Alert.alert('Index build failed', String(error)))
      .finally(() => {
        setBuilding(false);
        setBuildProgress(null);
        refreshCoverage();
      });
  };

  const indexPct = coverage.total > 0 ? Math.min(1, coverage.embedded / coverage.total) : 0;
  const indexDone = coverage.total > 0 && coverage.embedded >= coverage.total;

  return (
    <SettingsDetailScreen title="Library & stories" subtitle="Indexes, grouping and story playback">
      <SettingsGroup title="Similar images index" icon="sparkles-outline">
        <Text style={styles.sectionText}>
          {modelOk === false
            ? 'The embedding model failed to load on this device.'
            : 'Every image gets an on-device embedding so the app can group stories and find visually similar shots. New imports are indexed automatically.'}
        </Text>
        <View style={styles.progressHead}><Text style={styles.progressLabel}>Indexed</Text><Text style={styles.progressValue}>{coverage.embedded} / {coverage.total}</Text></View>
        <View style={styles.progressTrack} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(indexPct * 100) }}>
          <View style={[styles.progressFill, { width: `${Math.round(indexPct * 100)}%` }, indexDone && { backgroundColor: colors.ok }]} />
        </View>
        {building ? (
          <View style={styles.buildRow}><ActivityIndicator size="small" color={colors.accent} /><Text style={styles.buildText}>{buildProgress ? `Indexing ${buildProgress.done} / ${buildProgress.total}…` : 'Starting…'}</Text></View>
        ) : (
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: coverage.total === 0 || indexDone, busy: building }} style={[styles.primaryBtn, indexDone && styles.primaryBtnDone]} onPress={onBuildIndex} disabled={coverage.total === 0 || indexDone}>
            <Ionicons name={indexDone ? 'checkmark-circle' : 'cube-outline'} size={16} color={indexDone ? colors.ok : colors.onAccent} />
            <Text style={[styles.primaryBtnText, indexDone && { color: colors.ok }]}>
              {coverage.total === 0 ? 'Import images to build the index' : indexDone ? 'Index up to date' : `Index ${coverage.total - coverage.embedded} remaining`}
            </Text>
          </Pressable>
        )}
      </SettingsGroup>

      <SettingsGroup title="Search index" icon="search-outline">
        <Text style={styles.sectionText}>In-vault search runs on a small FTS index built from filenames, folders and metadata. It stays in sync automatically; rebuild it from the vault if anything drifts.</Text>
        {searchRebuilding ? (
          <View style={styles.buildRow}><ActivityIndicator size="small" color={colors.accent} /><Text style={styles.buildText}>Rebuilding search index…</Text></View>
        ) : (
          <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={async () => {
            setSearchRebuilding(true);
            try { await rebuildSearchIndex(); }
            catch (error) { Alert.alert('Search rebuild failed', String(error)); }
            finally { setSearchRebuilding(false); }
          }}>
            <Ionicons name="refresh-outline" size={16} color={colors.accent} /><Text style={styles.secondaryBtnText}>Rebuild search index</Text>
          </Pressable>
        )}
      </SettingsGroup>

      <SettingsGroup title="Stories" icon="film-outline">
        <SettingField label="Grouping threshold" hint="How visually similar images must be to share a story.">
          <SimilarityValue value={storyThreshold} />
          <SimilaritySlider label="Grouping threshold" value={storyThreshold} min={0.55} max={0.98} step={0.01} onChange={setStoryThreshold} />
        </SettingField>
        <Divider />
        <SettingField label="Reference similarity" hint="How close a frame must be to a reference to be grouped with it.">
          <SimilarityValue value={storyPinSimilarity} />
          <SimilaritySlider label="Reference similarity" value={storyPinSimilarity} min={0.7} max={0.99} step={0.01} onChange={setStoryPinSimilarity} />
        </SettingField>
        <Divider />
        <SettingField label="Playback speed" hint="Images per second. Stories encode as real video; the encoder caps output at 60.">
          <ChipRow label="Playback speed" options={STORY_FPS.map((fps) => ({ value: fps, label: String(fps) }))} value={storyFps} onChange={setStoryFps} />
        </SettingField>
        <Divider />
        <SettingField label="Image fit" hint="Applied when a story video is built.">
          <ChipRow label="Image fit" options={(['contain', 'cover', 'fill'] as StoryFit[]).map((fit) => ({ value: fit, label: fit[0].toUpperCase() + fit.slice(1) }))} value={storyFit} onChange={setStoryFit} compare={(a, b) => a === b} />
        </SettingField>
      </SettingsGroup>
    </SettingsDetailScreen>
  );
}
