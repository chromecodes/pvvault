import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from '@/components/Thumb';
import { useStoriesStore, useVaultStore } from '@/lib/store';
import { colors, spacing } from '@/lib/theme';
import type { Story } from '@/lib/types';

/** Smart story groups: clusters of visually-related images, ordered to flow. */
export default function StoriesScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const storyThreshold = useVaultStore((s) => s.storyThreshold);
  const stories = useStoriesStore((s) => s.stories);
  const building = useStoriesStore((s) => s.building);
  const rebuild = useStoriesStore((s) => s.rebuild);

  useEffect(() => {
    void rebuild(storyThreshold);
  }, [dataVersion, storyThreshold, rebuild]);

  // TEMP PROBE: auto-open first story
  useEffect(() => {
    if (stories.length > 0 && !building) {
      console.log(`[probe] auto-open ${stories[0].key} (${stories[0].items.length} imgs)`);
      router.push(`/story/${stories[0].key}`);
    }
  }, [stories, building]);

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.headerSafe}>
        <View style={styles.header}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>Stories</Text>
            <Text style={styles.headerCount}>
              {building
                ? 'grouping…'
                : `${stories.length} stor${stories.length === 1 ? 'y' : 'ies'} · grouped by similarity`}
            </Text>
          </View>
          <Pressable
            hitSlop={10}
            onPress={() => void rebuild(storyThreshold)}
            style={styles.headerBtn}
          >
            <Ionicons
              name={building ? 'hourglass-outline' : 'refresh-outline'}
              size={22}
              color={colors.text}
            />
          </Pressable>
        </View>
      </SafeAreaView>

      <FlashList
        data={stories}
        keyExtractor={(s) => s.key}
        numColumns={3}
        renderItem={({ item }) => <StoryCard story={item} />}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          building ? null : (
            <View style={styles.empty}>
              <Ionicons name="film-outline" size={44} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>No stories yet</Text>
              <Text style={styles.emptyText}>
                Import more images — visually related shots (same place, subject, or style) are
                grouped into stories automatically. Adjust the grouping in Settings → Stories.
              </Text>
            </View>
          )
        }
      />
    </View>
  );
}

function StoryCard({ story }: { story: Story }) {
  const cover = story.items[0];
  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.75, transform: [{ scale: 0.98 }] }]}
      onPress={() => router.push(`/story/${story.key}`)}
    >
      <View style={styles.cardThumbWrap}>
        <Thumb item={cover} radius={12} style={styles.cardThumb} showDuration={false} />
        <View style={styles.countBadge}>
          <Text style={styles.countText}>{story.items.length}</Text>
        </View>
        {story.pins.length > 0 && (
          <View style={styles.pinBadge}>
            <Ionicons name="pin" size={11} color={colors.accent} />
          </View>
        )}
      </View>
      <Text numberOfLines={1} style={styles.cardTitle}>
        {story.title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  headerSafe: { backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  headerTitleWrap: { flex: 1 },
  headerTitle: { color: colors.text, fontSize: 22, fontWeight: '700' },
  headerCount: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  headerBtn: { width: 34, alignItems: 'center' },
  listContent: { paddingHorizontal: spacing.md, paddingBottom: 32 },
  card: { flex: 1, padding: spacing.xs, alignItems: 'center' },
  cardThumbWrap: { width: '100%', aspectRatio: 1 },
  cardThumb: { width: '100%', height: '100%' },
  countBadge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    backgroundColor: 'rgba(11,14,19,0.85)',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  countText: { color: colors.text, fontSize: 11, fontWeight: '700' },
  pinBadge: {
    position: 'absolute',
    left: 8,
    top: 8,
    backgroundColor: 'rgba(11,14,19,0.85)',
    borderRadius: 8,
    padding: 3,
  },
  cardTitle: { color: colors.text, fontSize: 12, fontWeight: '600', marginTop: 6 },
  empty: { alignItems: 'center', paddingTop: 110, paddingHorizontal: 40, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
