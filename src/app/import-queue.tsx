import { useMemo } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { cancelJob, clearFinishedJobs, useImportQueueStore, type QueueJob } from '@/lib/import-queue';
import { formatBytes } from '@/lib/format';
import { jobStatusLabel, liveRowLabel } from '@/lib/queue-labels';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';

/** Queue detail: every archive, its status, live progress and cancel controls. */
export default function ImportQueueScreen() {
  const router = useRouter();
  const jobs = useImportQueueStore((s) => s.jobs);
  const live = useImportQueueStore((s) => s.live);

  const finishedCount = useMemo(
    () => jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'canceled').length,
    [jobs]
  );

  const onCancel = (job: QueueJob) => {
    if (job.status !== 'queued' && job.status !== 'running') return;
    Alert.alert(
      job.status === 'running' ? 'Stop this import?' : 'Remove from queue?',
      job.status === 'running'
        ? 'Already-imported files are kept; the rest of this archive will not import.'
        : 'This archive has not started importing yet.',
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
    Alert.alert('Clear finished imports?', 'Removes completed, failed and canceled imports from this list.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => void clearFinishedJobs() },
    ]);
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Import queue"
        subtitle="Imports run one at a time in the background"
        onBack={() => router.back()}
        actions={
          finishedCount > 0 ? (
            <HeaderIconButton icon="trash-outline" onPress={onClearFinished} color={colors.danger} round />
          ) : null
        }
      />

      <FlashList
        data={jobs}
        keyExtractor={(j) => j.id}
        renderItem={({ item }) => (
          <JobRow job={item} live={live && live.jobId === item.id ? live : null} onCancel={onCancel} />
        )}
        ListHeaderComponent={live && live.jobId === '' ? IndexingHeader : null}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={Separator}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="archive-outline" size={44} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>Nothing queued</Text>
            <Text style={styles.emptyText}>
              Pick .zip archives from the Folders tab — they import here one at a time while you
              keep using the vault.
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

/** Shown while the deferred embedding pass runs after the whole queue drained. */
function IndexingHeader() {
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}>
        <ActivityIndicator size="small" color={colors.accent} />
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowName}>Indexing imported media…</Text>
        <Text style={styles.rowSub}>Similarity and stories fill in after this pass</Text>
      </View>
    </View>
  );
}

function JobRow({
  job,
  live,
  onCancel,
}: {
  job: QueueJob;
  live: { done: number; total: number; currentFile: string | null; phase: 'extract' | 'encrypt' | 'embed' } | null;
  onCancel: (job: QueueJob) => void;
}) {
  const canCancel = job.status === 'queued' || job.status === 'running';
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
            color={
              job.status === 'done'
                ? colors.ok
                : job.status === 'failed'
                  ? colors.danger
                  : colors.textMuted
            }
          />
        )}
      </View>

      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={styles.rowName}>
          {job.name}
        </Text>
        {live ? (
          <>
            <Text style={styles.rowSub}>{liveRowLabel(live)}</Text>
            {live.currentFile ? (
              <Text numberOfLines={1} style={styles.rowFile}>
                {live.currentFile}
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={styles.rowSub}>
            {[
              job.sizeBytes != null ? formatBytes(job.sizeBytes) : null,
              jobStatusLabel(job),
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
  rowFile: { color: colors.textMuted, fontSize: 11 },
  rowError: { color: colors.danger, fontSize: 11 },
  cancelBtn: { padding: spacing.xs },
  empty: { alignItems: 'center', paddingTop: 110, paddingHorizontal: 40, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
