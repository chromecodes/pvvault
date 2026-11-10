/* eslint-disable react-hooks/refs -- player/refs are only accessed in callbacks and effects */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as Sharing from 'expo-sharing';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { router, useLocalSearchParams } from 'expo-router';
import { useStoriesStore, useVaultStore } from '@/lib/store';
import { buildStoryVideo, storyImageDurationSec, storyVideoKey } from '@/lib/encoder';
import { saveStoryOrder, setStoryPins } from '@/lib/db';
import { colors, spacing } from '@/lib/theme';
import { TimelineRibbon } from '@/components/TimelineRibbon';
import type { Story, VaultItem } from '@/lib/types';

const RIBBON_H = 140; // header row + thumbs + padding
const SCRUBBER_H = 44;
const FIXED_BOTTOM = RIBBON_H + SCRUBBER_H;

/**
 * Shorts-style player with a fixed bottom toolbar:
 * video scrubber + timeline ribbon (tap = jump · hold+drag = reorder).
 * Changes are STAGED — press Rebuild to render a new video.
 */
export default function StoryScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const stories = useStoriesStore((s) => s.stories);
  const bump = useVaultStore((s) => s.bump);
  const building = useStoriesStore((s) => s.building);
  const fps = useVaultStore((s) => s.storyFps);
  const fit = useVaultStore((s) => s.storyFit);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(8, insets.bottom);

  const [activeKey, setActiveKey] = useState<string | null>(key);
  const [activeTime, setActiveTime] = useState(0);
  const [activeDuration, setActiveDuration] = useState(0);
  const [paused, setPaused] = useState(false);
  const [loop, setLoop] = useState(true);
  const [buildTick, setBuildTick] = useState(0);
  const [builtKeys, setBuiltKeys] = useState<Record<string, string>>({});
  const playersRef = useRef(new Map<string, VideoPlayer>());

  const initialIndex = Math.max(
    0,
    stories.findIndex((s) => s.key === key)
  );
  const activeIndex = Math.max(
    0,
    stories.findIndex((s) => s.key === activeKey)
  );
  const activeStory = stories[activeIndex];
  const imgDur = useMemo(() => storyImageDurationSec(fps), [fps]);
  const currentIndex = activeStory
    ? Math.min(activeStory.items.length - 1, Math.floor(activeTime / imgDur))
    : 0;

  const handlePlayerCreated = useCallback((storyKey: string, p: VideoPlayer | null) => {
    if (p) playersRef.current.set(storyKey, p);
    else playersRef.current.delete(storyKey);
  }, []);

  const lastSeekRef = useRef(0);
  const handleTimeChange = useCallback(
    (storyKey: string, t: number, d: number) => {
      if (storyKey !== activeKey) return;
      if (Date.now() - lastSeekRef.current < 700) return; // let seeks stick (async player)
      setActiveTime(t);
      if (d > 0) setActiveDuration(d);
    },
    [activeKey]
  );

  const handleReorder = useCallback(
    (storyKey: string, items: VaultItem[]) => {
      void saveStoryOrder(storyKey, items.map((i) => i.id));
      useStoriesStore.setState({
        stories: useStoriesStore.getState().stories.map((s) =>
          s.key === storyKey ? { ...s, items } : s
        ),
      });
    },
    []
  );

  const handleBuilt = useCallback((storyKey: string, videoKey: string) => {
    setBuiltKeys((m) => ({ ...m, [storyKey]: videoKey }));
  }, []);

  const seek = (t: number) => {
    const p = activeKey ? playersRef.current.get(activeKey) : undefined;
    if (!p) return;
    const v = Math.max(0, t);
    p.currentTime = v;
    lastSeekRef.current = Date.now();
    setActiveTime(v);
  };

  const seekToIndex = (i: number) => {
    if (!activeStory) return;
    const n = activeStory.items.length;
    seek(((((i % n) + n) % n) * imgDur) + 0.001);
  };

  const toggleLoop = () => {
    const next = !loop;
    setLoop(next);
    const p = activeKey ? playersRef.current.get(activeKey) : undefined;
    if (p) p.loop = next;
  };

  // staged changes? (video key differs from the built one)
  const needsRebuild =
    !!activeStory &&
    !!builtKeys[activeStory.key] &&
    storyVideoKey(activeStory, { fps, fit, width: 1080, height: 1920 }) !== builtKeys[activeStory.key];

  const handlePinToggle = useCallback(
    (itemId: string, pinned: boolean) => {
      void (async () => {
        if (!activeStory) return;
        const pins = pinned
          ? [...activeStory.pins, itemId]
          : activeStory.pins.filter((pid) => pid !== itemId);
        await setStoryPins(activeStory.key, pins);
        const { orderCluster } = await import('@/lib/stories');
        const { getImageEmbeddings } = await import('@/lib/db');
        const rows = await getImageEmbeddings();
        const vecs = new Map<string, Float32Array>();
        for (const r of rows) {
          if (!r.embedding) continue;
          vecs.set(r.id, new Float32Array(r.embedding.buffer.slice(r.embedding.byteOffset, r.embedding.byteOffset + r.embedding.byteLength)));
        }
        const reordered = orderCluster(activeStory.items, vecs, pins);
        void saveStoryOrder(activeStory.key, reordered.map((i) => i.id));
        const updated: Story = { ...activeStory, pins, items: reordered };
        useStoriesStore.setState({
          stories: useStoriesStore.getState().stories.map((s) =>
            s.key === activeStory.key ? updated : s
          ),
        });
        bump();
      })();
    },
    [activeStory, bump]
  );

  if (!building && stories.length === 0) {
    return (
      <View style={styles.screen}>
        <SafeAreaView edges={['top']} style={styles.headerSafe}>
          <View style={styles.header}>
            <Pressable hitSlop={12} onPress={() => router.back()} style={styles.headerBtn}>
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </Pressable>
            <Text style={styles.headerTitle}>Stories</Text>
          </View>
        </SafeAreaView>
        <View style={styles.center}>
          <Text style={styles.hintText}>No stories yet</Text>
        </View>
      </View>
    );
  }

  const pageHeight = Math.max(200, height - FIXED_BOTTOM - bottomPad);

  return (
    <View style={styles.screen}>
      <FlatList
        data={stories}
        keyExtractor={(s) => s.key}
        pagingEnabled
        initialScrollIndex={initialIndex}
        getItemLayout={(_d, i) => ({ length: pageHeight, offset: pageHeight * i, index: i })}
        renderItem={({ item }) => (
          <ShortPage
            story={item}
            active={activeKey === item.key}
            width={width}
            pageHeight={pageHeight}
            paused={paused}
            loop={loop}
            fps={fps}
            fit={fit}
            buildTick={buildTick}
            onTogglePause={() => setPaused((p) => !p)}
            onTimeChange={handleTimeChange}
            onPlayerCreated={handlePlayerCreated}
            onBuilt={handleBuilt}
          />
        )}
        onViewableItemsChanged={({ viewableItems }) => {
          const top = viewableItems.find((v) => v.isViewable);
          if (top) {
            setActiveKey(top.item.key);
            setActiveTime(0);
            setActiveDuration(0);
          }
        }}
        viewabilityConfig={{ itemVisiblePercentThreshold: 80 }}
        windowSize={2}
        initialNumToRender={1}
        showsVerticalScrollIndicator={false}
      />

      {/* Fixed bottom toolbar: scrubber + timeline ribbon */}
      {activeStory && (
        <View style={[styles.fixedBottom, { paddingBottom: bottomPad }]}>
          <ScrubberRow
            position={activeTime}
            duration={activeDuration > 0 ? activeDuration : activeStory.items.length * imgDur}
            loop={loop}
            onToggleLoop={toggleLoop}
            needsRebuild={needsRebuild}
            onRebuild={() => setBuildTick((t) => t + 1)}
            onSeek={seek}
            disabled={!activeStory || !playersRef.current.get(activeStory.key)}
          />
          <TimelineRibbon
            story={activeStory}
            currentIndex={currentIndex}
            onSeekIndex={seekToIndex}
            onReorder={(items) => handleReorder(activeStory.key, items)}
            onPinToggle={handlePinToggle}
          />
        </View>
      )}
    </View>
  );
}

function ShortPage({
  story,
  active,
  width,
  pageHeight,
  paused,
  loop,
  fps,
  fit,
  buildTick,
  onTogglePause,
  onTimeChange,
  onPlayerCreated,
  onBuilt,
}: {
  story: Story;
  active: boolean;
  width: number;
  pageHeight: number;
  paused: boolean;
  loop: boolean;
  fps: number;
  fit: 'contain' | 'cover' | 'fill';
  buildTick: number;
  onTogglePause: () => void;
  onTimeChange: (storyKey: string, t: number, d: number) => void;
  onPlayerCreated: (storyKey: string, p: VideoPlayer | null) => void;
  onBuilt: (storyKey: string, videoKey: string) => void;
}) {
  const fitRef = useRef(fit);
  const storyRef = useRef(story);
  const fpsRef = useRef(fps);
  useEffect(() => {
    fitRef.current = fit;
    storyRef.current = story;
    fpsRef.current = fps;
  }, [fit, story, fps]);

  const [built, setBuilt] = useState<{ key: string; uri: string } | null>(null);
  const bump = useVaultStore((s) => s.bump);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [buildingNow, setBuildingNow] = useState(false);

  const wantKey = useMemo(
    () => storyVideoKey(story, { fps, fit, width: 1080, height: 1920 }),
    [story, fps, fit]
  );
  const videoUri = built && built.key === wantKey ? built.uri : built?.uri ?? null;

  const onBuiltRef = useRef(onBuilt);
  onBuiltRef.current = onBuilt;

  const build = useCallback(() => {
    const s = storyRef.current;
    const f = fpsRef.current;
    const fitMode = fitRef.current;
    let alive = true;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      setBuildingNow(true);
      setProgress(0);
      setFailed(false);
      try {
        const uri = await buildStoryVideo(s, {
          fps: f,
          fit: fitMode,
          width: 1080,
          height: 1920,
          onProgress: (p) => {
            if (alive) setProgress(p);
          },
        });
        const videoKey = storyVideoKey(s, { fps: f, fit: fitMode, width: 1080, height: 1920 });
        onBuiltRef.current(s.key, videoKey);
        if (alive) setBuilt({ key: videoKey, uri });
      } catch (e) {
        console.warn('story encode failed', e);
        if (alive) setFailed(true);
      } finally {
        if (alive) setBuildingNow(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // auto-build / auto-rebuild: fires when the page becomes active OR when
  // the story order / fps / fit changes (pin, reorder, settings)
  useEffect(() => {
    if (!active) return;
    if (built && built.key === wantKey) return; // already built with current settings
    const s = storyRef.current;
    const f = fpsRef.current;
    const fitMode = fitRef.current;
    let alive = true;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      setBuildingNow(true);
      setProgress(0);
      setFailed(false);
      try {
        const uri = await buildStoryVideo(s, {
          fps: f,
          fit: fitMode,
          width: 1080,
          height: 1920,
          onProgress: (p) => {
            if (alive) setProgress(p);
          },
        });
        const videoKey = storyVideoKey(s, { fps: f, fit: fitMode, width: 1080, height: 1920 });
        onBuiltRef.current(s.key, videoKey);
        if (alive) setBuilt({ key: videoKey, uri });
      } catch (e) {
        console.warn('story encode failed', e);
        if (alive) setFailed(true);
      } finally {
        if (alive) setBuildingNow(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, wantKey]);

  const player = useVideoPlayer(videoUri ?? null, (p) => {
    p.loop = true;
  });

  // report playback time + duration to the screen
  useEffect(() => {
    if (!videoUri) return;
    const t = setInterval(() => {
      onTimeChange(story.key, player.currentTime, player.duration);
    }, 300);
    return () => clearInterval(t);
  }, [videoUri, player, onTimeChange, story.key]);

  // apply loop
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- imperative player API
    player.loop = loop;
  }, [loop, player]);

  // play/pause
  useEffect(() => {
    if (!videoUri || !active) {
      player.pause();
      return;
    }
    if (paused) player.pause();
    else void player.play();
  }, [paused, active, videoUri, player]);

  // register/unregister the player for the screen-level controls
  useEffect(() => {
    onPlayerCreated(story.key, videoUri ? player : null);
  }, [story.key, videoUri, player, onPlayerCreated]);

  const handlePinToggle = useCallback(
    (itemId: string, pinned: boolean) => {
      void (async () => {
        const pins = pinned
          ? [...story.pins, itemId]
          : story.pins.filter((pid) => pid !== itemId);
        await setStoryPins(story.key, pins);
        // re-order the story: pinned frame first, then NN-chain
        const { orderCluster } = await import('@/lib/stories');
        const { getImageEmbeddings } = await import('@/lib/db');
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
        const reordered = orderCluster(story.items, vecs, pins);
        const updated: Story = { ...story, pins, items: reordered };
        useStoriesStore.setState({
          stories: useStoriesStore.getState().stories.map((s) =>
            s.key === story.key ? updated : s
          ),
        });
        bump();
      })();
    },
    [story, setStoryPins, bump]
  );

  const onShare = async () => {
    if (!videoUri) return;
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(videoUri, { mimeType: 'video/mp4', dialogTitle: story.title });
    }
  };

  return (
    <View style={[styles.page, { width, height: pageHeight }]}>
      {videoUri ? (
        <>
          <VideoView
            player={player}
            contentFit="contain"
            nativeControls={false}
            style={StyleSheet.absoluteFill}
          />
          {buildingNow && (
            <View style={styles.buildChip}>
              <Text style={styles.buildChipText}>
                {progress > 0 ? `Rebuilding… ${Math.round(progress * 100)}%` : 'Rebuilding…'}
              </Text>
            </View>
          )}
        </>
      ) : (
        <View style={styles.building}>
          {failed ? (
            <>
              <Ionicons name="alert-circle-outline" size={36} color={colors.danger} />
              <Text style={styles.hintText}>Could not build this story</Text>
            </>
          ) : (
            <>
              <Text style={styles.progressText}>
                {progress > 0 ? `${Math.round(progress * 100)}%` : '…'}
              </Text>
              <Text style={styles.hintText}>Building video from originals</Text>
            </>
          )}
        </View>
      )}

      {/* tap layer for pause/play — under the overlays so header buttons stay tappable */}
      <Pressable style={StyleSheet.absoluteFill} onPress={onTogglePause} />
      <View pointerEvents="box-none" style={styles.overlayTop}>
        <Pressable hitSlop={12} onPress={() => router.back()} style={styles.headerBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text numberOfLines={1} style={styles.titleText}>
            {story.title}
          </Text>
          <Text style={styles.subText}>
            {story.items.length} images · {fps} img/s
          </Text>
        </View>
        <Pressable hitSlop={10} onPress={() => void onShare()} style={styles.headerBtn}>
          <Ionicons
            name={videoUri ? 'share-social-outline' : 'hourglass-outline'}
            size={22}
            color={videoUri ? colors.accent : colors.textMuted}
          />
        </Pressable>
      </View>
      {paused && videoUri ? (
        <View pointerEvents="none" style={styles.playBadge}>
          <Ionicons name="play" size={26} color="rgba(255,255,255,0.9)" />
        </View>
      ) : null}
    </View>
  );
}

/** Fixed scrubber row: seek slider + loop toggle + rebuild button */
function ScrubberRow({
  position,
  duration,
  loop,
  onToggleLoop,
  needsRebuild,
  onRebuild,
  onSeek,
  disabled,
}: {
  position: number;
  duration: number;
  loop: boolean;
  onToggleLoop: () => void;
  needsRebuild: boolean;
  onRebuild: () => void;
  onSeek: (t: number) => void;
  disabled: boolean;
}) {
  const [trackW, setTrackW] = useState(0);
  const [dragT, setDragT] = useState<number | null>(null);
  const shown = dragT ?? position;
  const ratio = duration > 0 ? Math.max(0, Math.min(1, shown / duration)) : 0;

  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(1)
    .onUpdate((e) => {
      if (trackW <= 0 || disabled) return;
      const r = Math.max(0, Math.min(1, (e.absoluteX - 12) / (trackW - 24)));
      setDragT(r * duration);
    })
    .onEnd((e) => {
      if (trackW <= 0 || disabled) return;
      const r = Math.max(0, Math.min(1, (e.absoluteX - 12) / (trackW - 24)));
      onSeek(r * duration);
      setDragT(null);
    });

  const fmt = (t: number) => {
    const s = Math.floor(t);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  return (
    <View style={styles.scrubWrap}>
      <View style={styles.scrubRow}>
        <Text style={styles.timeText}>{fmt(shown)}</Text>
        <GestureDetector gesture={pan}>
          <View
            style={styles.track}
            onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
            hitSlop={{ top: 12, bottom: 12 }}
          >
            <View style={styles.trackBg} />
            <View style={[styles.trackFill, { width: `${ratio * 100}%` }]} />
            <View style={[styles.thumb, { left: `${ratio * 100}%` }]} />
          </View>
        </GestureDetector>
        <Text style={styles.timeText}>{fmt(duration)}</Text>
        <Pressable hitSlop={8} onPress={onToggleLoop} style={styles.loopBtn}>
          <Ionicons name="repeat" size={18} color={loop ? colors.accent : colors.textMuted} />
        </Pressable>
        {needsRebuild ? (
          <Pressable style={styles.rebuildBtn} onPress={onRebuild}>
            <Ionicons name="construct-outline" size={14} color={colors.accent} />
            <Text style={styles.rebuildText}>Rebuild</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  headerSafe: { backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '700' },
  headerBtn: { width: 38, alignItems: 'center' },
  page: { backgroundColor: '#000', overflow: 'hidden' },
  building: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#000',
  },
  progressText: { color: colors.accent, fontSize: 28, fontWeight: '800', fontVariant: ['tabular-nums'] },
  hintText: { color: colors.textMuted, fontSize: 13 },
  overlayTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 42,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  titleText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  subText: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 1 },
  playBadge: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -30,
    marginTop: -30,
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixedBottom: {
    backgroundColor: 'rgba(11,14,19,0.97)',
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  scrubWrap: { paddingHorizontal: spacing.md, paddingTop: 8 },
  scrubRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timeText: {
    color: colors.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    minWidth: 34,
    textAlign: 'center',
  },
  track: { flex: 1, height: 26, justifyContent: 'center' },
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
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: '#fff',
    marginLeft: -7,
  },
  loopBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  rebuildBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  rebuildText: { color: colors.accent, fontSize: 11, fontWeight: '700' },
  buildChip: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 12,
    backgroundColor: 'rgba(11,14,19,0.8)',
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  buildChipText: { color: colors.accent, fontSize: 11, fontWeight: '700' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
