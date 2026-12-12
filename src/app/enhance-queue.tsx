import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  cancelAllJobs,
  cancelJob,
  clearFinishedJobs,
  getEnhanceSettings,
  useUpscaleQueueStore,
  type EnhanceSettings,
  type UpscaleJob,
} from '@/lib/upscale-queue';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';

/**
 * Batch enhance queue: per-job status, live TILE progress, cancel controls
 * and the run-window summary (import-queue screen pattern).
 */
export default function EnhanceQueueScreen() {
  const router = useRouter();
  const jobs = useUpscaleQueueStore((s) => s.jobs);
  const live = useUpscaleQueueStore((s) => s.live);
  const [settings, setSettings] = useState<EnhanceSettings | null>(null);

  useEffect(() => {
    let alive = true;
    getEnhanceSettings().then((s) => {
      if (alive) setSettings(s);
    });
    return () => {
      alive = false;
    };
  }, [jobs]);

  const finishedCount = useMemo(
    () => jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'canceled').length,
    [jobs]
  );

  const onCancel = (job: UpscaleJob) => {
    if (job.status !== 'queued' && job.status !== 'running') return;
    Alert.alert(
      job.status === 'running' ? 'Stop this enhancement?' : 'Remove from queue?',
      job.status === 'running'
        ? 'The tile in progress finishes; the rest is skipped. The original is untouched.'
        : 'This image has not started enhancing yet.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: job.status === 'running' ? 'Stop' : 'Remove',
          style: 'destructive',
          onPress: () => void cancelJob(job.id),
        },
      ]
    );
  };

  const onClearFinished = () => {
    Alert.alert('Clear finished jobs?', 'Removes completed, failed and canceled enhancements from this list.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => void clearFinishedJobs() },
    ]);
  };

  const onCancelAll = () => {
    const pending = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
    if (pending === 0) return;
    Alert.alert('Cancel the whole queue?', `${pending} pending job${pending > 1 ? 's' : ''} will be stopped.`, [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Cancel all', style: 'destructive', onPress: () => void cancelAllJobs() },
    ]);
  };

  const windowLabel = settings
    ? settings.windowMode === 'anytime'
      ? 'Runs anytime the app is open'
      : `Night window ${String(Math.floor(settings.windowStart / 60)).padStart(2, '0')}:${String(settings.windowStart % 60).padStart(2, '0')}–${String(Math.floor(settings.windowEnd / 60)).padStart(2, '0')}:${String(settings.windowEnd % 60).padStart(2, '0')}`
    : '…';

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Enhance queue"
        subtitle={windowLabel}
        onBack={() => router.back()}
        actions={
          <>
            {finishedCount > 0 ? (
              <HeaderIconButton icon="trash-outline" onPress={onClearFinished} color={colors.danger} round />
            ) : null}
            {jobs.some((j) => j.status === 'queued' || j.status === 'running') ? (
              <HeaderIconButton icon="pause-circle-outline" onPress={onCancelAll} color={colors.danger} round />
            ) : null}
          </>
        }
      />

      <FlashList
        data={jobs}
        keyExtractor={(j) => j.id}
        renderItem={({ item }) => (
          <JobRow job={item} live={live && live.jobId === item.id ? live : null} onCancel={onCancel} />
        )}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={Separator}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="color-wand-outline" size={44} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>Nothing queued</Text>
            <Text style={styles.emptyText}>
              Queue images from the viewer (Enhance → Queue for batch) or from selection mode. They
              enhance here one at a time while the app is open; the window decides when.
            </Text>
          </View>
        }
      />
    </View>
  );
}

function Separator() {
  return <View style={styles.sep} />;
}

function JobRow({
  job,
  live,
  onCancel,
}: {
  job: UpscaleJob;
  live: { tilesDone: number; tilesTotal: number } | null;
  onCancel: (job: UpscaleJob) => void;
}) {
  const canCancel = job.status === 'queued' || job.status === 'running';
  const dims = job.srcWidth && job.srcHeight ? `${job.srcWidth}×${job.srcHeight} → ${job.srcWidth * 2}×${job.srcHeight * 2}` : null;
  return (
    <View style={styles.row}>
      <View style={[styles.rowIcon, job.status === 'failed' && styles.rowIconFailed]}>
        {job.status === 'running' ? (
          <ActivityIndicator size="small" color={colors.accent} />
        ) : (
          <Ionicons
            name={
              job.status === 'done'
                ? 'checkmark-circle'
                : job.status === 'failed'
                  ? 'alert-circle'
                  : job.status === 'canceled'
                    ? 'close-circle'
                    : 'time-outline'
            }
            size={20}
            color={job.status === 'done' ? colors.ok : job.status === 'failed' ? colors.danger : colors.textMuted}
          />
        )}
      </View>

      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={styles.rowName}>
          {job.srcName}
        </Text>
        {live ? (
          <Text style={styles.rowSub}>
            Enhancing · tile {live.tilesDone}/{live.tilesTotal || '…'}
          </Text>
        ) : (
          <Text style={styles.rowSub}>
            {[
              dims,
              job.status === 'done' ? 'Done' : job.status === 'failed' ? 'Failed' : job.status === 'canceled' ? 'Canceled' : 'Queued',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}
        {job.error ? (
          <Text numberOfLines={2} style={styles.rowError}>
            {job.error}
          </Text>
        ) : null}
      </View>

      {canCancel ? (
        <Pressable hitSlop={10} onPress={() => onCancel(job)} style={styles.cancelBtn}>
          <Ionicons name="close" size={20} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  listContent: { paddingHorizontal: spacing.sm, paddingBottom: 32 },
  sep: { height: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.md,
  },
  rowIcon: {
    width: 42,
    height: 42,
    borderRadius: radius.sm,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconFailed: { backgroundColor: 'rgba(239,68,68,0.15)' },
  rowBody: { flex: 1, gap: 2 },
  rowName: { color: colors.text, fontSize: 15, fontWeight: '500' },
  rowSub: { color: colors.textMuted, fontSize: 12 },
  rowError: { color: colors.danger, fontSize: 11 },
  cancelBtn: { padding: spacing.xs },
  empty: { alignItems: 'center', paddingTop: 110, paddingHorizontal: 40, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
