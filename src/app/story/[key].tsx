import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native-gesture-handler';
import { Thumb } from '@/components/Thumb';
import { useStoriesStore, useVaultStore } from '@/lib/store';
import { setStoryPins } from '@/lib/db';
import { mediaFileFor } from '@/lib/vault';
import { colors, spacing } from '@/lib/theme';
import type { Story, StoryFit, VaultItem } from '@/lib/types';

/**
 * Story player: slideshow of the ordered group. Reference frames ("pins")
 * rebuild the narrative around the chosen starting images.
 */
export default function StoryScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const storyKey = key as string;

  const stories = useStoriesStore((s) => s.stories);
  const building = useStoriesStore((s) => s.building);
  const pace = useVaultStore((s) => s.storyPace);
  const fps = useVaultStore((s) => s.storyFps);
  const fit = useVaultStore((s) => s.storyFit);
  const bump = useVaultStore((s) => s.bump);

  const story = useMemo(() => stories.find((s) => s.key === storyKey), [stories, storyKey]);

  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // auto-advance
  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    if (!playing || !story || story.items.length < 2) return;
    timer.current = setInterval(() => {
      setIndex((i: number) => (i + 1) % story.items.length);
    }, pace * 1000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [playing, pace, story]);

  const current = story?.items[Math.min(index, (story?.items.length ?? 1) - 1)];

  const togglePin = async () => {
    if (!story || !current) return;
    const pins = story.pins.includes(current.id)
      ? story.pins.filter((p: string) => p !== current.id)
      : [...story.pins, current.id];
    await setStoryPins(story.key, pins);
    // rebuild narrative around the new references
    const reordered = await rebuildOrder(story, pins);
    const updated: Story = { ...story, pins, items: reordered };
    useStoriesStore.setState({
      stories: useStoriesStore.getState().stories.map((s) => (s.key === story.key ? updated : s)),
    });
    bump();
    const newIndex = updated.items.findIndex((i) => i.id === current.id);
    setIndex(Math.max(0, newIndex));
  };

  if (!story && !building) {
    return (
      <View style={styles.screen}>
        <SafeAreaView edges={['top']} style={styles.headerSafe}>
          <View style={styles.header}>
            <Pressable hitSlop={12} onPress={() => router.back()} style={styles.headerBtn}>
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </Pressable>
            <Text style={styles.headerTitle}>Story</Text>
          </View>
        </SafeAreaView>
        <View style={styles.center}>
          <Text style={styles.hintText}>Story not found — regenerating…</Text>
        </View>
      </View>
    );
  }

  if (!story) {
    return (
      <View style={styles.screen}>
        <View style={styles.center}>
          <Text style={styles.hintText}>Loading story…</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.headerSafe}>
        <View style={styles.header}>
          <Pressable hitSlop={12} onPress={() => router.back()} style={styles.headerBtn}>
            <Ionicons name="arrow-back" size={24} color={colors.text} />
          </Pressable>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>{story.title}</Text>
            <Text style={styles.headerCount}>
              {story.items.length} images · {pace}s / image · {fps} fps
              {story.pins.length > 0 ? ` · ${story.pins.length} ref` : ''}
            </Text>
          </View>
          <Pressable
            hitSlop={10}
            onPress={() =>
              Alert.alert(
                'Export story as video',
                `Exporting "${story.title}" (${story.items.length} images, ${fps} fps) needs the native encoder — shipping in the next update. The player above is exactly what will be exported.`
              )
            }
            style={styles.headerBtn}
          >
            <Ionicons name="download-outline" size={22} color={colors.accent} />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Player */}
      <Pressable style={styles.player} onPress={() => setPlaying((p) => !p)}>
        {current && (
          <Image
            source={mediaFileFor(current)}
            style={StyleSheet.absoluteFill}
            contentFit={fit as StoryFit}
            transition={Math.min(400, Math.max(120, 1000 / fps))}
            cachePolicy="memory"
          />
        )}
        {!playing && (
          <View style={styles.pauseBadge}>
            <Ionicons name="play" size={30} color="rgba(255,255,255,0.9)" />
          </View>
        )}
        <View style={styles.progressRow}>
          {story.items.map((_item: VaultItem, i: number) => (
            <View key={i} style={[styles.progressDot, i === index && styles.progressDotOn]} />
          ))}
        </View>
      </Pressable>

      {/* Controls */}
      <View style={styles.controls}>
        <Pressable style={styles.ctlBtn} onPress={() => setIndex((i) => (i - 1 + story.items.length) % story.items.length)}>
          <Ionicons name="play-skip-back" size={20} color={colors.text} />
        </Pressable>
        <Pressable style={styles.ctlBtnBig} onPress={() => setPlaying((p) => !p)}>
          <Ionicons name={playing ? 'pause' : 'play'} size={24} color={colors.accent} />
        </Pressable>
        <Pressable style={styles.ctlBtn} onPress={() => setIndex((i) => (i + 1) % story.items.length)}>
          <Ionicons name="play-skip-forward" size={20} color={colors.text} />
        </Pressable>
        <View style={styles.ctlSpacer} />
        <Pressable
          style={[styles.pinBtn, current && story.pins.includes(current.id) && styles.pinBtnOn]}
          onPress={() => void togglePin()}
          disabled={!current}
        >
          <Ionicons
            name="pin"
            size={16}
            color={current && story.pins.includes(current.id) ? colors.accent : colors.text}
          />
          <Text
            style={[
              styles.pinBtnText,
              current && story.pins.includes(current.id) && { color: colors.accent },
            ]}
          >
            {current && story.pins.includes(current.id) ? 'Reference set' : 'Set as reference'}
          </Text>
        </Pressable>
      </View>

      {/* Ordered strip */}
      <View style={styles.stripWrap}>
        <StoryStrip story={story} index={index} onPick={setIndex} />
      </View>
    </View>
  );
}

/** Re-orders a story around new pins using the same chain heuristic. */
async function rebuildOrder(story: Story, pins: string[]) {
  const { getImageEmbeddings } = await import('@/lib/db');
  const { orderCluster } = await import('@/lib/stories');
  const rows = await getImageEmbeddings();
  const vecs = new Map<string, Float32Array>();
  for (const r of rows) {
    if (!r.embedding) continue;
    vecs.set(
      r.id,
      new Float32Array(
        r.embedding.buffer.slice(
          r.embedding.byteOffset,
          r.embedding.byteOffset + r.embedding.byteLength
        )
      )
    );
  }
  const members = story.items;
  return orderCluster(members, vecs, pins);
}

/** Horizontal ordered strip (tap to jump). */
function StoryStrip({
  story,
  index,
  onPick,
}: {
  story: Story;
  index: number;
  onPick: (i: number) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      {story.items.map((item: VaultItem, i: number) => (
        <Pressable key={item.id} onPress={() => onPick(i)}>
          <Thumb
            item={item}
            radius={8}
            showDuration={false}
            style={[
              styles.stripThumb,
              i === index && styles.stripThumbOn,
              story.pins.includes(item.id) && styles.stripThumbPinned,
            ]}
          />
        </Pressable>
      ))}
    </ScrollView>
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
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  headerTitleWrap: { flex: 1 },
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '700' },
  headerCount: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  headerBtn: { width: 34, alignItems: 'center' },
  player: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
  pauseBadge: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 60,
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressRow: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
  },
  progressDot: { width: 12, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)' },
  progressDotOn: { backgroundColor: '#fff' },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  ctlBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  ctlBtnBig: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctlSpacer: { flex: 1 },
  pinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pinBtnOn: { borderColor: colors.accent, backgroundColor: colors.accentDim },
  pinBtnText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  stripWrap: { paddingBottom: spacing.lg },
  strip: { paddingHorizontal: spacing.md, gap: 6 },
  stripThumb: { width: 52, height: 52, opacity: 0.55 },
  stripThumbOn: { opacity: 1, borderWidth: 2, borderColor: colors.accent },
  stripThumbPinned: { borderWidth: 2, borderColor: colors.ok },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hintText: { color: colors.textMuted, fontSize: 13 },
});
