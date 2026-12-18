import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from '@/components/Thumb';
import { StoriesSkeleton } from '@/components/Skeleton';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { MotionItem, MotionPressable } from '@/components/motion';
import { ExportSheet } from '@/components/ExportSheet';
import { useStoriesStore, useVaultStore } from '@/lib/store';
import { diag } from '@/lib/diag-log';
import { embeddingCoverage } from '@/lib/embeddings';
import { colors, radius, shadow, spacing, createThemedStyles} from '@/lib/theme';
import type { Story } from '@/lib/types';

/** Smart story groups: clusters of visually-related images, ordered to flow. */
export default function StoriesScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  useVaultStore((s) => s.appearanceVersion);
  const storyThreshold = useVaultStore((s) => s.storyThreshold);
  const storyPinSimilarity = useVaultStore((s) => s.storyPinSimilarity);
  const stories = useStoriesStore((s) => s.stories);
  const building = useStoriesStore((s) => s.building);
  const hydrated = useStoriesStore((s) => s.hydrated);
  const buildProgress = useStoriesStore((s) => s.buildProgress);
  const rebuild = useStoriesStore((s) => s.rebuild);
  const [exportStory, setExportStory] = useState<Story | null>(null);
  const [coverage, setCoverage] = useState<{ embedded: number; total: number } | null>(null);

  // Rebuild ONLY when the Stories page is opened (focused) — not on slider
  // movement or while it's mounted in the background. The store skips the work
  // when nothing changed (same settings + same vault), so opening the page is a
  // cache hit unless a setting or the vault actually changed.
  const thresholdRef = useRef(storyThreshold);
  const pinRef = useRef(storyPinSimilarity);
  const versionRef = useRef(dataVersion);
  useEffect(() => {
    thresholdRef.current = storyThreshold;
    pinRef.current = storyPinSimilarity;
    versionRef.current = dataVersion;
  }, [storyThreshold, storyPinSimilarity, dataVersion]);

  // Indexing visibility: stories are built from embeddings, so while the
  // TFLite pass is still running (thousands of images take many minutes), the
  // empty state explains that instead of claiming there are no stories.
  useFocusEffect(
    useCallback(() => {
      void embeddingCoverage()
        .then(setCoverage)
        .catch(() => {});
    }, [])
  );

  useFocusEffect(
    useCallback(() => {
      // Let the navigation transition finish before doing any clustering work.
      // The rAF probe logs scheduled vs fired — on Android, JS-timer-driven
      // callbacks (rAF included) can stall while the activity is paused, and a
      // stalled rAF here means rebuild never runs (stuck skeletons). A timer
      // fallback triggers the rebuild even when the rAF callback is lost;
      // `fired` guards against a double run.
      let fired = false;
      const kick = (via: 'raf' | 'timer-fallback') => {
        if (fired) return;
        fired = true;
        diag.info('stories', `rebuild via ${via}`, { version: versionRef.current });
        void rebuild(thresholdRef.current, pinRef.current, versionRef.current).catch((e) => {
          diag.error('stories', `rebuild failed: ${e instanceof Error ? e.message : String(e)}`);
        });
      };
      diag.info('stories', 'focus: rAF scheduled');
      const frame = requestAnimationFrame(() => kick('raf'));
      const fallback = setTimeout(() => {
        diag.warn('stories', 'rAF did not fire — using timer fallback');
        kick('timer-fallback');
      }, 350);
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(fallback);
      };
    }, [rebuild])
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Stories"
        subtitle={
          !hydrated
            ? 'Loading stories…'
            : building
              ? `Grouping by similarity…${
                  buildProgress ? ` ${Math.round(buildProgress.pct * 100)}%` : ''
                }`
              : coverage && coverage.total > 0
                ? `${stories.length} stor${stories.length === 1 ? 'y' : 'ies'} · ${stories.reduce((sum, s) => sum + s.items.length, 0)} of ${coverage.total} images grouped`
                : `${stories.length} stor${stories.length === 1 ? 'y' : 'ies'} · grouped by similarity`
        }
        actions={
          <HeaderIconButton
            icon={building ? 'hourglass-outline' : 'refresh-outline'}
            onPress={() => void rebuild(storyThreshold, storyPinSimilarity, dataVersion, true)}
            round
          />
        }
      />

      <FlashList
        data={stories}
        keyExtractor={(s) => s.key}
        numColumns={2}
        renderItem={({ item, index }) => (
          <MotionItem index={index}>
            <StoryCard story={item} onExport={setExportStory} />
          </MotionItem>
        )}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          !hydrated || building ? (
            <View>
              <StoriesSkeleton />
              {buildProgress ? (
                <View style={styles.buildCard}>
                  <View style={styles.buildRow}>
                    <Text style={styles.buildLabel}>
                      {buildProgress.label}… {Math.round(buildProgress.pct * 100)}%
                    </Text>
                  </View>
                  <View style={styles.buildTrack}>
                    <View
                      style={[styles.buildFill, { width: `${Math.max(3, Math.round(buildProgress.pct * 100))}%` }]}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          ) : coverage && coverage.embedded < coverage.total ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons name="sparkles-outline" size={40} color={colors.accent} />
              </View>
              <Text style={styles.emptyTitle}>
                Indexing images… {coverage.embedded}/{coverage.total}
                {coverage.total > 0
                  ? ` (${Math.round((coverage.embedded / coverage.total) * 100)}%)`
                  : ''}
              </Text>
              <Text style={styles.emptyText}>
                Stories are built from visual similarity, which needs each image indexed first.
                Indexing keeps running in the background behind the PVVault notification.
              </Text>
            </View>
          ) : (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons name="film-outline" size={40} color={colors.accent} />
              </View>
              <Text style={styles.emptyTitle}>No stories yet</Text>
              <Text style={styles.emptyText}>
                Import more images — visually related shots (same place, subject, or style) are
                grouped into stories automatically. Stories cluster every indexed image.
                Adjust grouping in Settings → Stories.
              </Text>
            </View>
          )
        }
      />

      {exportStory && (
        <ExportSheet
          visible
          story={exportStory}
          onClose={() => setExportStory(null)}
        />
      )}
    </View>
  );
}

function StoryCard({ story, onExport }: { story: Story; onExport: (s: Story) => void }) {
  const cover = story.items[0];
  return (
    <MotionPressable
      style={styles.card}
      onPress={() => router.push(`/story/${story.key}`)}
      onLongPress={() => onExport(story)}
      accessibilityLabel={story.title}
    >
      <View style={styles.cardCover}>
        <Thumb item={cover} radius={0} style={StyleSheet.absoluteFill} showDuration={false} />

        <View style={styles.cardTop}>
          {story.pins.length > 0 && (
            <View style={styles.pinBadge}>
              <Ionicons name="pin" size={11} color={colors.accent} />
              <Text style={styles.pinText}>{story.pins.length}</Text>
            </View>
          )}
          <Pressable
            hitSlop={8}
            style={({ pressed }) => [styles.exportBtn, pressed && { opacity: 0.6 }]}
            onPress={() => onExport(story)}
          >
            <Ionicons name="download-outline" size={15} color="#fff" />
          </Pressable>
        </View>

        <View style={styles.cardFooter}>
          <Text numberOfLines={1} style={styles.cardTitle}>
            {story.title}
          </Text>
          <Text style={styles.cardSub}>{story.items.length} frames</Text>
        </View>
      </View>
    </MotionPressable>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  listContent: { paddingHorizontal: spacing.md, paddingBottom: 32, paddingTop: spacing.xs },
  card: {
    flex: 1,
    margin: spacing.xs,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  cardPressed: { opacity: 0.85, transform: [{ scale: 0.985 }] },
  cardCover: { width: '100%', aspectRatio: 3 / 4, backgroundColor: colors.surfaceElevated },
  cardTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.sm,
  },
  pinBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(11,14,19,0.8)',
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  pinText: { color: colors.accent, fontSize: 10, fontWeight: '800' },
  exportBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(11,14,19,0.7)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFooter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: 'rgba(11,14,19,0.78)',
    gap: 1,
  },
  cardTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  cardSub: { color: 'rgba(255,255,255,0.7)', fontSize: 11 },
  empty: { alignItems: 'center', paddingTop: 80, paddingHorizontal: 40, gap: 10 },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: radius.pill,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  buildCard: {
    marginTop: spacing.xl,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 8,
  },
  buildRow: { flexDirection: 'row', justifyContent: 'center' },
  buildLabel: { color: colors.text, fontSize: 13, fontWeight: '600' },
  buildTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accentDim,
    overflow: 'hidden',
  },
  buildFill: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
});
