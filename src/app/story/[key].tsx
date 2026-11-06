import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Sharing from 'expo-sharing';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { router, useLocalSearchParams } from 'expo-router';
import { useStoriesStore, useVaultStore } from '@/lib/store';

import { buildStoryVideo, storyImageDurationSec, storyVideoKey } from '@/lib/encoder';
import { TimelineRibbon } from '@/components/TimelineRibbon';
import { colors, spacing } from '@/lib/theme';
import type { Story, VaultItem } from '@/lib/types';

/**
 * Shorts-style player: vertical swipe between stories. Each page plays the
 * story's natively-encoded MP4 (built once from originals, cached) — true video.
 */
export default function StoryScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const stories = useStoriesStore((s) => s.stories);
  const building = useStoriesStore((s) => s.building);
  const { width, height } = useWindowDimensions();
  const [activeKey, setActiveKey] = useState<string | null>(key);

  const initialIndex = Math.max(
    0,
    stories.findIndex((s) => s.key === key)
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

  return (
    <View style={styles.screen}>
      <FlatList
        data={stories}
        keyExtractor={(s) => s.key}
        pagingEnabled
        initialScrollIndex={initialIndex}
        getItemLayout={(_d, i) => ({ length: height, offset: height * i, index: i })}
        renderItem={({ item }) => <ShortPage story={item} active={activeKey === item.key} width={width} height={height} />}
        onViewableItemsChanged={({ viewableItems }) => {
          const top = viewableItems.find((v) => v.isViewable);
          if (top) setActiveKey(top.item.key);
        }}
        viewabilityConfig={{ itemVisiblePercentThreshold: 80 }}
        windowSize={2}
        initialNumToRender={1}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function ShortPage({
  story,
  active,
  width,
  height,
}: {
  story: Story;
  active: boolean;
  width: number;
  height: number;
}) {
  const fps = useVaultStore((s) => s.storyFps);
  const fit = useVaultStore((s) => s.storyFit);

  const [built, setBuilt] = useState<{ key: string; uri: string } | null>(null);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const playerRef = useRef<VideoPlayer | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const handlePlayerCreated = useCallback((pl: VideoPlayer | null) => {
    playerRef.current = pl;
  }, []);
  const handleIndexChange = useCallback((i: number) => setCurrentIndex(i), []);

  const imgDur = useMemo(() => storyImageDurationSec(fps), [fps]);
  const wantKey = useMemo(
    () => storyVideoKey(story, { fps, fit, width, height }),
    [story, fps, fit, width, height]
  );
  const videoUri = built && built.key === wantKey ? built.uri : null;

  // build lazily when the page is active
  useEffect(() => {
    console.log(`[probe] build effect: active=${active} wantKey=${wantKey} built=${built?.key ?? 'none'}`);
    if (!active) return;
    if (built && built.key === wantKey) return;
    let alive = true;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      setProgress(0);
      setFailed(false);
      try {
        const uri = await buildStoryVideo(story, {
          fps,
          fit,
          width,
          height,
          onProgress: (p) => {
            if (alive) setProgress(p);
          },
        });
        if (alive) setBuilt({ key: wantKey, uri });
      } catch (e) {
        console.warn('story encode failed', e);
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, wantKey, built, story]);

  const onShare = async () => {
    if (!videoUri) return;
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(videoUri, { mimeType: 'video/mp4', dialogTitle: story.title });
    }
  };

  const seekToIndex = useCallback(
    (i: number) => {
      const pl = playerRef.current;
      const n = story.items.length;
      if (!pl || n === 0) return;
      pl.currentTime = ((((i % n) + n) % n) * imgDur) + 0.001;
      setPaused(false);
      void pl.play();
    },
    [story.items.length, imgDur]
  );

  const onReorder = useCallback(
    (items: VaultItem[]) => {
      useStoriesStore.setState({
        stories: useStoriesStore.getState().stories.map((s) =>
          s.key === story.key ? { ...s, items } : s
        ),
      });
    },
    [story.key]
  );

  const pinnedNow = story.pins.length > 0;

  return (
    <View style={[styles.page, { width, height }]}>
      {videoUri ? (
        <StoryVideo
          key={videoUri}
          uri={videoUri}
          active={active}
          paused={paused}
          onPlayerCreated={handlePlayerCreated}
          onTap={() => setPaused((pv) => !pv)}
          fps={fps}
          onIndexChange={handleIndexChange}
        />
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

      <View pointerEvents="box-none" style={styles.overlayTop}>
        <Pressable hitSlop={12} onPress={() => router.back()} style={styles.headerBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text numberOfLines={1} style={styles.titleText}>
            {story.title}
          </Text>
          <Text style={styles.subText}>
            {story.items.length} images · {fps} img/s{pinnedNow ? ' · has reference' : ''}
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

      <View pointerEvents="box-none" style={styles.overlayBottom}>
        {paused && videoUri ? (
          <View style={styles.playBadge}>
            <Ionicons name="play" size={26} color="rgba(255,255,255,0.9)" />
          </View>
        ) : null}
      </View>

      {/* Timeline ribbon toolbar: tap = jump · hold+drag = reorder · pin mode = references */}
      <TimelineRibbon
        story={story}
        currentIndex={Math.min(currentIndex, story.items.length - 1)}
        playing={!paused && !!videoUri}
        fps={fps}
        onSeekIndex={seekToIndex}
        onReorder={onReorder}
      />
    </View>
  );
}

/** Owns the player for one built video. Remounts per video (keyed by uri). */
function StoryVideo({
  uri,
  active,
  paused,
  onTap,
  onPlayerCreated,
  fps,
  onIndexChange,
}: {
  uri: string;
  active: boolean;
  paused: boolean;
  onTap: () => void;
  onPlayerCreated: (p: VideoPlayer | null) => void;
  fps: number;
  onIndexChange: (i: number) => void;
}) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
  });
  const playerStatus = useEvent(player, 'statusChange', { status: player.status, error: undefined });
  const imgDur = storyImageDurationSec(fps);

  useEffect(() => {
    onPlayerCreated(player);
    return () => onPlayerCreated(null);
  }, [player, onPlayerCreated]);

  useEffect(() => {
    console.log(`[probe] video status: ${playerStatus.status}`, playerStatus.error ? String(playerStatus.error) : '');
  }, [playerStatus.status, playerStatus.error]);

  useEffect(() => {
    if (!active || paused) {
      player.pause();
      return;
    }
    void player.play();
  }, [active, paused, player]);

  // which story image is on screen right now (drives the timeline highlight)
  useEffect(() => {
    const t = setInterval(() => {
      if (playerStatus.status !== 'readyToPlay') return;
      onIndexChange(Math.floor(player.currentTime / imgDur));
    }, 350);
    return () => clearInterval(t);
  }, [player, playerStatus.status, imgDur, onIndexChange]);

  return (
    <Pressable style={StyleSheet.absoluteFill} onPress={onTap}>
      <VideoView
        player={player}
        contentFit="contain"
        nativeControls={false}
        style={StyleSheet.absoluteFill}
      />
    </Pressable>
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
  page: { flex: 1, backgroundColor: '#000' },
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
    paddingTop: 46,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  titleText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  subText: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 1 },
  overlayBottom: {
    position: 'absolute',
    bottom: 30,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 12,
  },
  pinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11,14,19,0.7)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pinBtnOn: { borderColor: colors.accent, backgroundColor: colors.accentDim },
  pinBtnText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  playBadge: {
    position: 'absolute',
    alignSelf: 'center',
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
