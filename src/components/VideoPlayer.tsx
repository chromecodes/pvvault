/* eslint-disable react-hooks/refs, react-hooks/immutability -- the imperative
 * expo-video player API and reanimated shared values are mutated in callbacks. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  clamp,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { mediaFileFor } from '@/lib/vault';
import { formatDuration } from '@/lib/format';
import { colors, spacing, createThemedStyles} from '@/lib/theme';
import type { VaultItem } from '@/lib/types';

const SPEEDS = [0.5, 1, 1.5, 2];
const SEEK_STEP = 10; // seconds per double-tap

/**
 * Custom video player: tap to toggle chrome, double-tap a side to seek ±10s,
 * horizontal swipe to scrub (the pager is scroll-disabled while a video is
 * active, so swipes seek instead of paging), vertical drag on the left =
 * brightness, on the right = volume, pinch = zoom, plus speed and rotate
 * controls. Chrome visibility is owned by the viewer modal (single source
 * of truth — it auto-hides during playback and taps toggle both layers).
 */
export function VideoPlayer({ item, isActive, chromeVisible = true, onToggleChrome, onShowChrome }: {
  item: VaultItem;
  isActive: boolean;
  chromeVisible?: boolean;
  onToggleChrome?: () => void;
  onShowChrome?: () => void;
}) {
  const file = mediaFileFor(item);
  const uri = file.exists ? file.uri : null;
  const { width, height } = useWindowDimensions();

  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });

  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(item.duration_ms ? item.duration_ms / 1000 : 0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const chrome = chromeVisible;
  const scrubStart = useRef(0);
  const scrubTarget = useRef(0);
  const [hud, setHud] = useState<{ kind: 'bright' | 'vol' | 'seek'; value: number; label: string } | null>(null);

  // reanimated values
  const dim = useSharedValue(0); // 0 = full brightness, up to 0.75
  const zoom = useSharedValue(1);
  const savedZoom = useSharedValue(1);

  const brightRef = useRef(0); // 0..1
  const volRef = useRef(1);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashHud = useCallback((value: { kind: 'bright' | 'vol' | 'seek'; value: number; label: string }) => {
    setHud(value);
    if (hudTimer.current) clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => setHud(null), 800);
  }, []);

  const setOrientation = useCallback(async (toLandscape: boolean) => {
    setLandscape(toLandscape);
    try {
      const ScreenOrientation = await import('expo-screen-orientation');
      await ScreenOrientation.lockAsync(
        toLandscape
          ? ScreenOrientation.OrientationLock.LANDSCAPE
          : ScreenOrientation.OrientationLock.DEFAULT
      );
    } catch {
      /* module not linked yet — ignore */
    }
  }, []);

  // poll playback position
  useEffect(() => {
    if (!isActive) return;
    const t = setInterval(() => {
      setPosition(player.currentTime);
      if (player.duration > 0) setDuration(player.duration);
      setPlaying(player.playing);
    }, 300);
    return () => clearInterval(t);
  }, [isActive, player]);

  // play/pause based on active state
  useEffect(() => {
    if (!isActive || !uri) {
      player.pause();
      return;
    }
    player.play();
  }, [isActive, uri, player]);

  // restore orientation when leaving the player
  useEffect(() => {
    return () => {
      void setOrientation(false);
    };
  }, [setOrientation]);

  const togglePlay = useCallback(() => {
    if (player.playing) player.pause();
    else player.play();
    setPlaying(player.playing);
    if (!chromeVisible) onShowChrome?.();
  }, [player, chromeVisible, onShowChrome]);

  const seekBy = useCallback(
    (delta: number) => {
      const t = clamp(player.currentTime + delta, 0, player.duration || 0);
      player.currentTime = t;
      setPosition(t);
      flashHud({ kind: 'seek', value: t, label: `${delta > 0 ? '+' : ''}${delta}s` });
    },
    [player, flashHud]
  );

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    player.playbackRate = next;
    setSpeed(next);
    flashHud({ kind: 'seek', value: 0, label: `${next}×` });
  };

  const toggleMute = () => {
    const next = !muted;
    player.muted = next;
    setMuted(next);
    flashHud({ kind: 'vol', value: next ? 0 : volume, label: next ? 'Muted' : `${Math.round(volume * 100)}%` });
  };

  // ---- gestures ----
  const gesture = useMemo(() => {
    const doubleTap = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .onEnd((e) => {
        if (e.x < width * 0.35) seekBy(-SEEK_STEP);
        else if (e.x > width * 0.65) seekBy(SEEK_STEP);
        else togglePlay();
      });

    const singleTap = Gesture.Tap()
      .runOnJS(true)
      .onEnd((_e, success) => {
        if (!success) return;
        onToggleChrome?.();
      });

    // Horizontal scrub: full-width swipe = half the duration, clamped.
    // Inert while pinch-zoomed (the swipe then belongs to zoom panning).
    const horizontal = Gesture.Pan()
      .minDistance(8)
      .activeOffsetX([-12, 12])
      .failOffsetY([-12, 12])
      .runOnJS(true)
      .onStart(() => {
        scrubStart.current = player.currentTime;
        scrubTarget.current = player.currentTime;
        if (!chromeVisible) onShowChrome?.();
      })
      .onUpdate((e) => {
        if (zoom.value > 1.05) return;
        const dur = player.duration || duration;
        if (!dur) return;
        const delta = (e.translationX / Math.max(width, 1)) * dur * 0.5;
        const t = clamp(scrubStart.current + delta, 0, dur);
        scrubTarget.current = t;
        flashHud({
          kind: 'seek',
          value: t,
          label: `${delta >= 0 ? '+' : '-'}${Math.abs(Math.round(delta))}s`,
        });
      })
      .onEnd(() => {
        if (zoom.value <= 1.05 && player.duration > 0) {
          player.currentTime = scrubTarget.current;
          setPosition(scrubTarget.current);
        }
        setHud(null);
      })
      .onFinalize(() => setHud(null));

    const vertical = Gesture.Pan()
      .minDistance(8)
      .activeOffsetY([-12, 12])
      .failOffsetX([-16, 16])
      .runOnJS(true)
      .onStart((e) => {
        const side = e.x < width / 2 ? 'bright' : 'vol';
        flashHud({
          kind: side === 'bright' ? 'bright' : 'vol',
          value: side === 'bright' ? brightRef.current : volRef.current,
          label: `${Math.round((side === 'bright' ? brightRef.current : volRef.current) * 100)}%`,
        });
      })
      .onUpdate((e) => {
        const side = e.x < width / 2 ? 'bright' : 'vol';
        const delta = -e.translationY / (height * 0.6);
        if (side === 'bright') {
          const v = clamp(brightRef.current + delta, 0.15, 1);
          brightRef.current = v;
          dim.value = (1 - v) * 0.75;
          flashHud({ kind: 'bright', value: v, label: `${Math.round(v * 100)}%` });
        } else {
          const v = clamp(volRef.current + delta, 0, 1);
          volRef.current = v;
          player.volume = v;
          setVolume(v);
          flashHud({ kind: 'vol', value: v, label: `${Math.round(v * 100)}%` });
        }
      })
      .onEnd(() => setHud(null));

    const pinch = Gesture.Pinch()
      .onStart(() => {
        savedZoom.value = zoom.value;
      })
      .onUpdate((e) => {
        zoom.value = clamp(savedZoom.value * e.scale, 1, 4);
      })
      .onEnd(() => {
        if (zoom.value <= 1.02) zoom.value = withTiming(1);
      });

    return Gesture.Simultaneous(
      pinch,
      Gesture.Exclusive(horizontal, vertical),
      Gesture.Exclusive(doubleTap, singleTap),
    );
  }, [width, height, duration, seekBy, togglePlay, player, dim, zoom, savedZoom, flashHud, chromeVisible, onToggleChrome, onShowChrome]);

  const videoStyle = useAnimatedStyle(() => ({
    transform: [{ scale: zoom.value }],
  }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.value }));

  const progress = duration > 0 ? clamp(position / duration, 0, 1) : 0;

  if (!uri) {
    return (
      <View style={styles.missing}>
        <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
        <Text style={styles.missingText}>File missing</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <GestureDetector gesture={gesture}>
        <View style={styles.stage}>
          <Animated.View style={[styles.fill, videoStyle]}>
            <VideoView
              player={player}
              style={styles.fill}
              contentFit="contain"
              nativeControls={false}
              allowsPictureInPicture={false}
            />
          </Animated.View>

          {/* brightness dim */}
          <Animated.View pointerEvents="none" style={[styles.fill, styles.dim, dimStyle]} />

          {/* center play button */}
          {chrome ? (
            <Pressable style={styles.centerBtn} onPress={togglePlay}>
              <Ionicons name={playing ? 'pause' : 'play'} size={34} color="#fff" />
            </Pressable>
          ) : null}

          {/* gesture HUD */}
          {hud ? (
            <View style={styles.hud} pointerEvents="none">
              <Ionicons
                name={
                  hud.kind === 'bright'
                    ? 'sunny'
                    : hud.kind === 'vol'
                      ? volume === 0 || muted
                        ? 'volume-mute'
                        : 'volume-high'
                      : hud.label.startsWith('+')
                        ? 'play-forward'
                        : 'play-back'
                }
                size={20}
                color="#fff"
              />
              <Text style={styles.hudText}>{hud.label}</Text>
            </View>
          ) : null}

          {/* bottom chrome */}
          {chrome ? (
            <View style={styles.bottom} pointerEvents="box-none">
              <View style={styles.row}>
                <Text style={styles.time}>{formatDuration(Math.round(position * 1000))}</Text>
                <SeekBar
                  progress={progress}
                  onSeek={(ratio) => {
                    const t = ratio * (player.duration || 0);
                    player.currentTime = t;
                    setPosition(t);
                  }}
                />
                <Text style={styles.time}>{formatDuration(Math.round(duration * 1000))}</Text>
              </View>
              <View style={styles.controls}>
                <ControlButton icon="play-back" label={`${SEEK_STEP}s`} onPress={() => seekBy(-SEEK_STEP)} />
                <ControlButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause' : 'Play'} onPress={togglePlay} />
                <ControlButton icon="play-forward" label={`${SEEK_STEP}s`} onPress={() => seekBy(SEEK_STEP)} />
                <ControlButton icon={muted ? 'volume-mute' : 'volume-high'} label={`${Math.round((muted ? 0 : volume) * 100)}%`} onPress={toggleMute} />
                <ControlButton icon="speedometer-outline" label={`${speed}×`} onPress={cycleSpeed} />
                <ControlButton
                  icon="scan-outline"
                  label="Rotate"
                  onPress={() => void setOrientation(!landscape)}
                />
              </View>
            </View>
          ) : null}
        </View>
      </GestureDetector>
    </View>
  );
}

function SeekBar({ progress, onSeek }: { progress: number; onSeek: (ratio: number) => void }) {
  const wRef = useRef(0);
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => {
          if (wRef.current > 0) onSeek(clamp(e.x / wRef.current, 0, 1));
        })
        .onUpdate((e) => {
          if (wRef.current > 0) onSeek(clamp(e.x / wRef.current, 0, 1));
        }),
    [onSeek]
  );
  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.trackHit}
        onLayout={(e) => {
          wRef.current = e.nativeEvent.layout.width;
        }}
      >
        <View style={styles.track} />
        <View style={[styles.trackFill, { width: `${progress * 100}%` }]} />
        <View style={[styles.knob, { left: `${progress * 100}%` }]} />
      </View>
    </GestureDetector>
  );
}

function ControlButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={({ pressed }) => [styles.ctrl, pressed && { opacity: 0.6 }]} onPress={onPress}>
      <Ionicons name={icon} size={18} color="#fff" />
      <Text style={styles.ctrlLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = createThemedStyles({
  root: { flex: 1, backgroundColor: '#000' },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  dim: { backgroundColor: '#000' },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  missingText: { color: colors.textMuted, fontSize: 13 },
  centerBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hud: {
    position: 'absolute',
    alignSelf: 'center',
    top: '42%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  hudText: { color: '#fff', fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.45)',
    gap: spacing.sm,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  time: { color: '#fff', fontSize: 11, fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'center' },
  trackHit: { flex: 1, height: 26, justifyContent: 'center' },
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  trackFill: { position: 'absolute', left: 0, height: 4, borderRadius: 2, backgroundColor: colors.accent },
  knob: {
    position: 'absolute',
    width: 13,
    height: 13,
    borderRadius: 7,
    marginLeft: -6,
    backgroundColor: '#fff',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ctrl: { alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 4, minWidth: 52 },
  ctrlLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 10, fontWeight: '600' },
});
