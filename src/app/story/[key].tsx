/* eslint-disable react-hooks/refs -- player/refs are only accessed in callbacks and effects */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/nav';
import { useStoriesStore, useVaultStore } from '@/lib/store';
import { buildStoryVideo, storyImageDurationSec, storyVideoKey } from '@/lib/encoder';
import { getImageEmbeddings } from '@/lib/db';
import { orderClusterWithGroups, reorderWithinGroups } from '@/lib/stories';
import { mergeStories } from '@/lib/story-merge';
import { colors, spacing, createThemedStyles} from '@/lib/theme';
import { TimelineRibbon } from '@/components/TimelineRibbon';
import { ExportSheet } from '@/components/ExportSheet';
import { MergeSheet } from '@/components/MergeSheet';
import { StoryPlayerSkeleton } from '@/components/Skeleton';
import { MotionItem } from '@/components/motion';
import type { Story, VaultItem } from '@/lib/types';

/**
 * Load every image embedding as a float vector map, cached for the session so
 * repeated pin/reorder operations don't re-read + re-copy every vector from
 * SQLCipher. Invalidated when the vault changes (see the dataVersion effect).
 */
let embeddingVectors: Map<string, Float32Array> | null = null;

async function loadEmbeddingVectors(): Promise<Map<string, Float32Array>> {
  if (embeddingVectors) return embeddingVectors;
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
  embeddingVectors = vecs;
  return vecs;
}

// A player handle can be released the instant expo-video recreates the player
// (which happens as soon as a reordered story re-encodes). Touching a released
// shared object throws — swallow it rather than crashing the app.
function safeSetCurrentTime(p: VideoPlayer | undefined, t: number): void {
  if (!p) return;
  try {
    p.currentTime = t;
  } catch {
    /* player already released */
  }
}

function safeSetLoop(p: VideoPlayer | undefined, value: boolean): void {
  if (!p) return;
  try {
    p.loop = value;
  } catch {
    /* player already released */
  }
}

function safePlayer(fn: () => void): void {
  try {
    fn();
  } catch {
    /* player already released */
  }
}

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
  const building = useStoriesStore((s) => s.building);
  const builtVideoKeys = useStoriesStore((s) => s.builtVideoKeys);
  const setBuiltVideoKey = useStoriesStore((s) => s.setBuiltVideoKey);
  const commitStories = useStoriesStore((s) => s.commitStories);
  const fps = useVaultStore((s) => s.storyFps);
  const fit = useVaultStore((s) => s.storyFit);
  const pinSim = useVaultStore((s) => s.storyPinSimilarity);
  const bump = useVaultStore((s) => s.bump);
  useVaultStore((s) => s.appearanceVersion);
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(8, insets.bottom);

  const [activeKey, setActiveKey] = useState<string | null>(key);
  const [activeTime, setActiveTime] = useState(0);
  const [activeDuration, setActiveDuration] = useState(0);
  const [paused, setPaused] = useState(false);
  const [loop, setLoop] = useState(true);
  const [buildTick, setBuildTick] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  /** true while a reference change is being re-computed (embeddings + order) */
  const [pinBusy, setPinBusy] = useState(false);
  const pinBusyRef = useRef(false);
  const playersRef = useRef(new Map<string, VideoPlayer>());

  // Deep link safety: the tab may never have been opened, but the player needs
  // the persisted build (boot preloads it too; this is idempotent).
  useEffect(() => {
    void useStoriesStore.getState().ensureLoaded();
  }, []);

  // Embeddings may have been added/removed with the vault — drop the cache.
  useEffect(() => {
    embeddingVectors = null;
  }, [dataVersion]);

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

  // Jump the playhead to the start so the reordered result is shown immediately
  // (the old frame-to-time mapping no longer applies after a reorder — BUG-5/GAP-3).
  const resetPlayhead = useCallback(() => {
    safeSetCurrentTime(activeKey ? playersRef.current.get(activeKey) : undefined, 0);
    lastSeekRef.current = Date.now();
    setActiveTime(0);
  }, [activeKey]);

  const handleReorder = useCallback(
    (storyKey: string, items: VaultItem[]) => {
      const story = useStoriesStore.getState().stories.find((s) => s.key === storyKey);
      if (!story) return;
      // A frame's reference group is decided by similarity, not position, so a
      // drag only reshuffles frames *within* their group (and the tail). That
      // keeps a frame shared by two references in the higher-similarity group
      // and always keeps the reference at the head of its group.
      const constrained = reorderWithinGroups(
        story.items,
        story.groupStarts ?? [0],
        items.map((i) => i.id),
        story.pins
      );
      const next = useStoriesStore.getState().stories.map((s) =>
        s.key === storyKey ? { ...s, items: constrained } : s
      );
      void commitStories(next, {
        orders: [{ key: storyKey, ids: constrained.map((i) => i.id) }],
      }).catch((e) => console.warn('story reorder persist failed', e));
      resetPlayhead();
    },
    [commitStories, resetPlayhead]
  );

  const handleBuilt = useCallback(
    (storyKey: string, videoKey: string) => {
      void setBuiltVideoKey(storyKey, videoKey);
    },
    [setBuiltVideoKey]
  );

  const handleTogglePause = useCallback(() => setPaused((p) => !p), []);
  const handleExport = useCallback(() => setExportOpen(true), []);
  const handleMergeOpen = useCallback(() => setMergeOpen(true), []);

  /** Fold `other` into the active story, then return to the Stories tab. */
  const handleMerge = useCallback(
    async (other: Story) => {
      if (!activeStory) return;
      const vecs = await loadEmbeddingVectors();
      const merged = await mergeStories(activeStory, other, vecs, pinSim);
      const mergedStory: Story = {
        key: merged.key,
        title: activeStory.title,
        members: merged.members,
        items: merged.items,
        groupStarts: merged.groupStarts,
        pins: merged.pins,
      };
      const next = useStoriesStore
        .getState()
        .stories.filter((s) => s.key !== other.key)
        .map((s) => (s.key === activeStory.key ? mergedStory : s));
      await commitStories(next, {
        vectors: vecs,
        pins: [{ key: merged.key, ids: merged.pins }],
        orders: [{ key: merged.key, ids: merged.items.map((i) => i.id) }],
        deleteKeys: [other.key],
      });
      bump();
      goBack('/stories');
    },
    [activeStory, pinSim, bump, commitStories]
  );

  const seek = (t: number) => {
    const p = activeKey ? playersRef.current.get(activeKey) : undefined;
    if (!p) return;
    const v = Math.max(0, t);
    safeSetCurrentTime(p, v);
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
    safeSetLoop(activeKey ? playersRef.current.get(activeKey) : undefined, next);
  };

  // staged changes? (video key differs from the built one)
  const needsRebuild =
    !!activeStory &&
    !!builtVideoKeys[activeStory.key] &&
    storyVideoKey(activeStory, { fps, fit, width: 1080, height: 1920 }) !==
      builtVideoKeys[activeStory.key];

  // While the preview is stale the video still plays the old order, so the
  // timeline highlight and tap-to-seek would point at the wrong frame — hide /
  // disable them until Rebuild is pressed.
  const stale = needsRebuild;

  // Shared path for every reference-order change (pin, unpin, swap). Recomputes
  // the algorithm layout from the full cluster membership. The algorithm output
  // is authoritative: each reference is immediately followed by the frames in
  // its similarity group, so children always follow the reference they belong
  // to — including when references are swapped.
  const applyPins = useCallback(
    (nextPins: string[]) => {
      if (!activeStory || pinBusyRef.current) return; // ignore taps while re-computing
      const story = activeStory;
      pinBusyRef.current = true;
      setPinBusy(true);
      void (async () => {
        try {
          const vecs = await loadEmbeddingVectors();
          const members = story.members ?? story.items;
          const { items, groupStarts } = await orderClusterWithGroups(
            members,
            vecs,
            nextPins,
            pinSim
          );
          const updated: Story = { ...story, pins: nextPins, items, groupStarts };
          const next = useStoriesStore
            .getState()
            .stories.map((s) => (s.key === story.key ? updated : s));
          await commitStories(next, {
            vectors: vecs,
            pins: [{ key: story.key, ids: nextPins }],
            orders: [{ key: story.key, ids: items.map((i) => i.id) }],
          });
          resetPlayhead();
        } catch (e) {
          console.warn('reference update failed', e);
        } finally {
          pinBusyRef.current = false;
          setPinBusy(false);
        }
      })();
    },
    [activeStory, pinSim, resetPlayhead, commitStories]
  );

  const handlePinToggle = useCallback(
    (itemId: string, pinned: boolean) => {
      if (!activeStory) return;
      applyPins(
        pinned
          ? [...activeStory.pins, itemId]
          : activeStory.pins.filter((pid) => pid !== itemId)
      );
    },
    [activeStory, applyPins]
  );

  /** Swap the position of two reference frames (e.g. ref #1 with ref #3). */
  const handleSwapPins = useCallback(
    (aId: string, bId: string) => {
      if (!activeStory) return;
      const pins = [...activeStory.pins];
      const ia = pins.indexOf(aId);
      const ib = pins.indexOf(bId);
      if (ia < 0 || ib < 0 || ia === ib) return;
      [pins[ia], pins[ib]] = [pins[ib], pins[ia]];
      applyPins(pins);
    },
    [activeStory, applyPins]
  );

  if (!building && stories.length === 0) {
    return (
      <View style={styles.screen}>
        <SafeAreaView edges={['top']} style={styles.headerSafe}>
          <View style={styles.header}>
            <Pressable hitSlop={12} onPress={() => goBack('/stories')} style={styles.headerBtn}>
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
            onTogglePause={handleTogglePause}
            onTimeChange={handleTimeChange}
            onPlayerCreated={handlePlayerCreated}
            onBuilt={handleBuilt}
            onExport={handleExport}
            onMerge={handleMergeOpen}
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
            currentIndex={stale ? -1 : currentIndex}
            busy={pinBusy}
            stale={stale}
            onSeekIndex={seekToIndex}
            onReorder={(items) => handleReorder(activeStory.key, items)}
            onPinToggle={handlePinToggle}
            onSwapPins={handleSwapPins}
          />
        </View>
      )}

      {activeStory && exportOpen ? (
        <ExportSheet visible story={activeStory} onClose={() => setExportOpen(false)} />
      ) : null}

      {activeStory && mergeOpen ? (
        <MergeSheet
          current={activeStory}
          stories={stories}
          onClose={() => setMergeOpen(false)}
          onMerge={handleMerge}
        />
      ) : null}
    </View>
  );
}

function ShortPageImpl({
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
  onExport,
  onMerge,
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
  onExport: () => void;
  onMerge: () => void;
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
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [buildingNow, setBuildingNow] = useState(false);

  // The built video is kept even when the order/settings change (staged): a
  // reorder only rewrites the timeline, and the encode runs when Rebuild is
  // pressed. The screen compares `built.key` with the current key to decide
  // whether the Rebuild button should appear.
  const videoUri = built?.uri ?? null;

  const onBuiltRef = useRef(onBuilt);
  onBuiltRef.current = onBuilt;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const buildingRef = useRef(false);

  // Encode the story from the CURRENT order. Deliberately NOT tied to the
  // story order: reorder/pin/swap/fps/fit changes are staged in the timeline and
  // only encoded when the user presses Rebuild (keeps ordering instant and
  // avoids re-encoding a 200+ frame video on every tap).
  const startBuild = useCallback(() => {
    if (buildingRef.current) return;
    buildingRef.current = true;
    const s = storyRef.current;
    const f = fpsRef.current;
    const fitMode = fitRef.current;
    setBuildingNow(true);
    setProgress(0);
    setFailed(false);
    void (async () => {
      try {
        const uri = await buildStoryVideo(s, {
          fps: f,
          fit: fitMode,
          width: 1080,
          height: 1920,
          onProgress: (p) => {
            if (mountedRef.current) setProgress(p);
          },
        });
        const videoKey = storyVideoKey(s, { fps: f, fit: fitMode, width: 1080, height: 1920 });
        onBuiltRef.current(s.key, videoKey);
        if (mountedRef.current) setBuilt({ key: videoKey, uri });
      } catch (e) {
        console.warn('story encode failed', e);
        if (mountedRef.current) setFailed(true);
      } finally {
        buildingRef.current = false;
        if (mountedRef.current) setBuildingNow(false);
      }
    })();
  }, []);

  // Build once when the page first becomes active (cache hit if already encoded).
  // A staged order change does NOT re-trigger this — only a fresh page does.
  useEffect(() => {
    if (active && !built) startBuild();
  }, [active, built, startBuild]);

  // Manual rebuild: the Rebuild button bumps `buildTick`. Only the active page
  // responds; scrolling to another page afterwards does not rebuild it.
  useEffect(() => {
    if (buildTick > 0 && activeRef.current) startBuild();
  }, [buildTick, startBuild]);

  const player = useVideoPlayer(videoUri ?? null, (p) => {
    p.loop = true;
  });

  // report playback time + duration to the screen
  useEffect(() => {
    if (!videoUri) return;
    const t = setInterval(() => {
      safePlayer(() => onTimeChange(story.key, player.currentTime, player.duration));
    }, 300);
    return () => clearInterval(t);
  }, [videoUri, player, onTimeChange, story.key]);

  // apply loop
  useEffect(() => {
    safeSetLoop(player, loop);
  }, [loop, player]);

  // play/pause
  useEffect(() => {
    if (!videoUri || !active) {
      safePlayer(() => player.pause());
      return;
    }
    if (paused) safePlayer(() => player.pause());
    else safePlayer(() => void player.play());
  }, [paused, active, videoUri, player]);

  // register/unregister the player for the screen-level controls
  useEffect(() => {
    onPlayerCreated(story.key, videoUri ? player : null);
    return () => onPlayerCreated(story.key, null);
  }, [story.key, videoUri, player, onPlayerCreated]);

  return (
    <View style={[styles.page, { width, height: pageHeight }]}>
      {videoUri ? (
        <>
          <MotionItem key={videoUri} y={0} style={StyleSheet.absoluteFill}>
            <VideoView
              player={player}
              contentFit="contain"
              nativeControls={false}
              style={StyleSheet.absoluteFill}
            />
          </MotionItem>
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
              <Pressable style={styles.retryBtn} onPress={startBuild}>
                <Ionicons name="refresh" size={14} color={colors.accent} />
                <Text style={styles.rebuildText}>Try again</Text>
              </Pressable>
            </>
          ) : (
            <>
              <StoryPlayerSkeleton width={width} height={pageHeight * 0.6} />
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
        <Pressable hitSlop={12} onPress={() => goBack('/stories')} style={styles.headerBtn}>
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
        <Pressable hitSlop={10} onPress={onMerge} style={styles.headerBtn}>
          <Ionicons name="git-merge-outline" size={22} color={colors.accent} />
        </Pressable>
        <Pressable
          hitSlop={10}
          onPress={onExport}
          disabled={!videoUri}
          style={styles.headerBtn}
        >
          <Ionicons
            name={videoUri ? 'download-outline' : 'hourglass-outline'}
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

/** Memoized so the 300 ms playback poll (which only affects the scrubber/ribbon)
 *  doesn't re-render every story page. */
const ShortPage = memo(ShortPageImpl);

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

const styles = createThemedStyles({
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
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginTop: 4,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
