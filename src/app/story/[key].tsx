import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Thumb } from '@/components/Thumb';
import { useStoriesStore, useVaultStore } from '@/lib/store';
import { setStoryPins } from '@/lib/db';
import { frameFileFor, mediaFileFor, thumbFileFor } from '@/lib/vault';
import { colors, spacing } from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

/**
 * Story player: slideshow at `fps` images per second (120 fps = 120 images in 1s).
 * Reference frames ("pins") rebuild the narrative around the chosen images.
 */
export default function StoryScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const storyKey = key as string;

  const stories = useStoriesStore((s) => s.stories);
  const building = useStoriesStore((s) => s.building);
  const fps = useVaultStore((s) => s.storyFps);
  const fit = useVaultStore((s) => s.storyFit);

  const story = useMemo(() => stories.find((s) => s.key === storyKey), [stories, storyKey]);

  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);

  // --- video-like sequencer ---
  // Elapsed-clock on requestAnimationFrame: the displayed frame is always the
  // correct one for the current time (no drift, no skipped accumulation).
  // High fps uses 512px thumbnails (fast decode sustains the rate); low fps
  // slideshows use full-resolution originals. Next frames are prefetched so
  // cuts are instant — no transition, no blink.
  const intervalMs = Math.max(8, Math.round(1000 / fps));
  // fast playback (>10 fps): 512px thumbs (decode ~5ms) — quality irrelevant at speed
  // slow playback: 1080px story frames (decode ~30ms) — quality matters here
  const fastMode = fps > 10;
  const elapsedRef = useRef(0);
  const startRef = useRef(0);

  const frameUri = (i: number): string | null => {
    if (!story) return null;
    const item = story.items[((i % story.items.length) + story.items.length) % story.items.length];
    const first = fastMode ? thumbFileFor(item) : frameFileFor(item);
    const second = fastMode ? frameFileFor(item) : thumbFileFor(item);
    if (first && first.exists) return first.uri;
    if (second && second.exists) return second.uri;
    const f = mediaFileFor(item);
    return f.exists ? f.uri : null;
  };

  const seekTo = (i: number) => {
    const n = story?.items.length ?? 0;
    if (n === 0) return;
    const wrapped = ((i % n) + n) % n;
    elapsedRef.current = wrapped * intervalMs;
    startRef.current = Date.now() - elapsedRef.current;
    setIndex(wrapped);
  };

  useEffect(() => {
    // story/fps changed: restart clock from zero (index self-corrects on first tick)
    elapsedRef.current = 0;
    startRef.current = Date.now();
  }, [storyKey, intervalMs]);

  useEffect(() => {
    if (!playing || !story || story.items.length < 2) return;
    startRef.current = Date.now() - elapsedRef.current;
    let raf = 0;
    const tick = () => {
      const total = story.items.length * intervalMs;
      const e = (Date.now() - startRef.current) % total;
      elapsedRef.current = e;
      const idx = Math.min(story.items.length - 1, Math.floor(e / intervalMs));
      // functional update: React bails out when the frame hasn't changed
      setIndex((prev: number) => (prev === idx ? prev : idx));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, intervalMs, story]);

  // Prefetch the next frames so hard cuts never blank
  useEffect(() => {
    if (!story) return;
    for (let k = 1; k <= 3; k++) {
      const uri = frameUri(index + k);
      if (uri) void Image.prefetch(uri);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, story, fastMode]);

  const current = story?.items[Math.min(index, (story?.items.length ?? 1) - 1)];

  const togglePin = async () => {
    if (!story || !current) return;
    const pins = story.pins.includes(current.id)
      ? story.pins.filter((p: string) => p !== current.id)
      : [...story.pins, current.id];
    await setStoryPins(story.key, pins);
    const reordered = await rebuildOrder(story, pins);
    const updated: Story = { ...story, pins, items: reordered };
    useStoriesStore.setState({
      stories: useStoriesStore.getState().stories.map((s) => (s.key === story.key ? updated : s)),
    });
    setIndex(Math.max(0, updated.items.findIndex((i) => i.id === current.id)));
  };

  if (!story) {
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
          <Text style={styles.hintText}>{building ? 'Loading story…' : 'Story not found — regenerating…'}</Text>
        </View>
      </View>
    );
  }

  const pinned = !!current && story.pins.includes(current.id);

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
              {story.items.length} images · {fps} fps{pinned ? ' · pinned ref' : ''}
            </Text>
          </View>
          <Pressable
            hitSlop={10}
            onPress={() =>
              Alert.alert(
                'Export story as video',
                `Exporting "${story.title}" (${story.items.length} frames @ ${fps} fps) needs the native encoder — shipping in the next update.`
              )
            }
            style={styles.headerBtn}
          >
            <Ionicons name="download-outline" size={22} color={colors.accent} />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Player — fit changes remount the image so contain/cover/fill always apply */}
      <Pressable style={styles.player} onPress={() => setPlaying((p) => !p)}>
        {current && frameUri(index) && (
          <Image
            key={fit}
            source={frameUri(index)!}
            style={{ width: '100%', height: '100%' }}
            contentFit={fit}
            cachePolicy="memory"
            recyclingKey={current.id}
          />
        )}
        {!playing && (
          <View style={styles.pauseBadge}>
            <Ionicons name="play" size={30} color="rgba(255,255,255,0.9)" />
          </View>
        )}
        {/* Scrubber at the bottom */}
        <View style={styles.scrubberWrap}>
          <Scrubber count={story.items.length} index={index} onPick={seekTo} />
          <Text style={styles.scrubberLabel}>
            {index + 1} / {story.items.length}
          </Text>
        </View>
      </Pressable>

      {/* Controls */}
      <View style={styles.controls}>
        <Pressable style={styles.ctlBtn} onPress={() => seekTo(index - 1)}>
          <Ionicons name="play-skip-back" size={20} color={colors.text} />
        </Pressable>
        <Pressable style={styles.ctlBtnBig} onPress={() => setPlaying((p) => !p)}>
          <Ionicons name={playing ? 'pause' : 'play'} size={24} color={colors.accent} />
        </Pressable>
        <Pressable style={styles.ctlBtn} onPress={() => seekTo(index + 1)}>
          <Ionicons name="play-skip-forward" size={20} color={colors.text} />
        </Pressable>
        <View style={styles.ctlSpacer} />
        <Pressable
          style={[styles.pinBtn, pinned && styles.pinBtnOn]}
          onPress={() => void togglePin()}
          disabled={!current}
        >
          <Ionicons name="pin" size={16} color={pinned ? colors.accent : colors.text} />
          <Text style={[styles.pinBtnText, pinned && { color: colors.accent }]}>
            {pinned ? 'Reference set' : 'Set as reference'}
          </Text>
        </Pressable>
      </View>

      {/* Ordered strip */}
      <View style={styles.stripWrap}>
        <StoryStrip story={story} index={index} onPick={seekTo} />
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
  return orderCluster(story.items, vecs, pins);
}

/**
 * Draggable scrubber: track + thumb, drag or tap to seek.
 * Pure gesture-handler — no native slider dependency.
 */
function Scrubber({
  count,
  index,
  onPick,
}: {
  count: number;
  index: number;
  onPick: (i: number) => void;
}) {
  const [trackW, setTrackW] = useState(0);
  const [offset, setOffset] = useState(0);
  const progress = count > 1 ? index / (count - 1) : 0;

  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(1)
    .onBegin((e) => setOffset(e.absoluteX - progress * trackW))
    .onUpdate((e) => {
      if (trackW <= 0 || count <= 1) return;
      const r = Math.max(0, Math.min(1, (e.absoluteX - offset) / trackW));
      onPick(Math.round(r * (count - 1)));
    });
  const tap = Gesture.Tap()
    .runOnJS(true)
    .onEnd((e) => {
      if (trackW <= 0 || count <= 1) return;
      onPick(Math.round(Math.max(0, Math.min(1, e.x / trackW)) * (count - 1)));
    });

  return (
    <GestureDetector gesture={Gesture.Race(pan, tap)}>
      <View
        style={styles.track}
        onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
        hitSlop={{ top: 12, bottom: 12 }}
      >
        <View style={styles.trackBg} />
        <View style={[styles.trackFill, { width: `${progress * 100}%` }]} />
        <View style={[styles.thumb, { left: `${progress * 100}%` }]} />
      </View>
    </GestureDetector>
  );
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
    bottom: 70,
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrubberWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 14,
    gap: 4,
  },
  track: { height: 28, justifyContent: 'center' },
  trackBg: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  trackFill: {
    position: 'absolute',
    left: 0,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  thumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#fff',
    marginLeft: -7,
  },
  scrubberLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 11,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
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
