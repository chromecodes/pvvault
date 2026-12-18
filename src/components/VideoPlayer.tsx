/* eslint-disable react-hooks/refs, react-hooks/immutability -- the imperative
 * expo-video player API and reanimated shared values are mutated in callbacks. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useEvent } from 'expo';
import * as Sharing from 'expo-sharing';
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
import { colors, spacing, createThemedStyles } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';
import { getVideoSettings, getVideoAdjustment, setVideoAdjustment, setVideoResumePosition, useVideoSettings } from '@/lib/media-settings';
import {
  ADJUSTMENT_PRESETS, IDENTITY_ADJUSTMENT, SWIPE_FRACTION, adjustmentTransform,
  FIXED_RATIO_VALUES, fitRect, hasColourAdjustment, presetByName, sanitizeAdjustment,
  type FitMode, type FixedRatio, type VideoAdjustment, type VideoSpeed,
} from '@/lib/media-core';
import { adjustedVideoView, codecWarningForMime, type AdjustedPositionEvent } from '@/lib/adjusted-video';
import { derivedFileFor, hasDerivedCopy } from '@/lib/video-transcode';
import { getVideoTranscodeJob, subscribeVideoTranscodeJobs, transcodeVideoCopy } from '@/lib/video-transcode-queue';
import { SimilaritySlider } from './settings/SettingsPrimitives';

const SPEEDS: VideoSpeed[] = [0.5, 1, 1.5, 2];
/** Native GL view resolved once at module load (null off-Android / Expo Go). */
const AdjustedVideoView = adjustedVideoView();
const ROTATIONS: VideoAdjustment['rotation'][] = [0, 90, 180, 270];

/**
 * Custom video player (1.4 settings-driven): tap toggles chrome,
 * double-tap sides seek by the configured step, horizontal swipe scrubs
 * at the configured sensitivity, vertical drags = brightness/volume,
 * pinch zoom, speed/rotate/adjustments controls. Colour adjustments run
 * on the native GL view when active (Path A); otherwise expo-video.
 * Chrome visibility is owned by the viewer modal.
 */
export function VideoPlayer({ item, isActive, chromeVisible = true, onToggleChrome, onShowChrome, onDeleteRequest }: {
  item: VaultItem;
  isActive: boolean;
  chromeVisible?: boolean;
  onToggleChrome?: () => void;
  onShowChrome?: () => void;
  onDeleteRequest?: () => void;
}) {
  const file = mediaFileFor(item);
  const [derivedState, setDerivedState] = useState(() => ({
    itemId: item.id, useDerived: hasDerivedCopy(item), hasDerived: hasDerivedCopy(item),
  }));
  if (derivedState.itemId !== item.id) {
    setDerivedState({ itemId: item.id, useDerived: hasDerivedCopy(item), hasDerived: hasDerivedCopy(item) });
  }
  const useDerived = derivedState.useDerived;
  const hasDerived = derivedState.hasDerived;
  const setUseDerived = useCallback((v: boolean | ((prev: boolean) => boolean)) => {
    setDerivedState((cur) => ({ ...cur, useDerived: typeof v === 'function' ? v(cur.useDerived) : v }));
  }, []);
  const setHasDerived = useCallback((v: boolean) => {
    setDerivedState((cur) => ({ ...cur, hasDerived: v }));
  }, []);
  const derived = useCallback(() => derivedFileFor(item), [item]);

  const uri = useDerived ? derived().uri : file.exists ? file.uri : null;
  const { width, height } = useWindowDimensions();

  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status, error: undefined });

  const settings = useVideoSettings();
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [adj, setAdj] = useState<VideoAdjustment>(IDENTITY_ADJUSTMENT);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(item.duration_ms ? item.duration_ms / 1000 : 0);
  const [playing, setPlaying] = useState(false);
  const [wantPlaying, setWantPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [glError, setGlError] = useState<string | null>(null);
  const [glKey, setGlKey] = useState(0);
  const [codecWarning, setCodecWarning] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [trimState, setTrimState] = useState<{ itemId: string; startMs: number; endMs: number | null }>({
    itemId: item.id, startMs: 0, endMs: null,
  });
  if (trimState.itemId !== item.id) {
    setTrimState({ itemId: item.id, startMs: 0, endMs: null });
  }
  const trimStartMs = trimState.startMs;
  const trimEndMs = trimState.endMs;
  const trimActive = trimStartMs > 0 || trimEndMs !== null;
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const chrome = chromeVisible;

  const scrubStart = useRef(0);
  const scrubTarget = useRef(0);
  const [hud, setHud] = useState<{ kind: 'bright' | 'vol' | 'seek'; value: number; label: string } | null>(null);

  const dim = useSharedValue(0);
  const zoom = useSharedValue(1);
  const savedZoom = useSharedValue(1);

  const brightRef = useRef(0);
  const volRef = useRef(1);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positionRef = useRef(0);
  const durationRef = useRef(item.duration_ms ? item.duration_ms / 1000 : 0);
  const lastSavedMsRef = useRef(-1);
  const resumedRef = useRef(false);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const adjRef = useRef(adj);
  adjRef.current = adj;

  const flashHud = useCallback((value: { kind: 'bright' | 'vol' | 'seek'; value: number; label: string }) => {
    setHud(value);
    if (hudTimer.current) clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => setHud(null), 800);
  }, []);

  // Load persisted settings + per-video adjustment once per item.
  useEffect(() => {
    let alive = true;
    resumedRef.current = false;
    lastSavedMsRef.current = -1;
    void Promise.all([getVideoSettings(), getVideoAdjustment(item.id)]).then(([s, a]) => {
      if (!alive) return;
      setAdj(a);
      setSettingsLoaded(true);
      void s;
    }).catch(() => { if (alive) setSettingsLoaded(true); });
    return () => { alive = false; };
  }, [item.id]);

  // Effective adjustment: playing the derived copy means baked-in values
  // must not be applied a second time.
  const effectiveAdj = useMemo<VideoAdjustment>(() => (
    useDerived
      ? { ...adj, brightness: 0, contrast: 1, saturation: 1, warmth: 0, rotation: 0, flipH: false, flipV: false }
      : adj
  ), [adj, useDerived]);

  const useGl = !useDerived && hasColourAdjustment(effectiveAdj) && AdjustedVideoView != null && !glError;
  const useGlRef = useRef(useGl);
  useGlRef.current = useGl;

  const effectiveFit: FitMode = effectiveAdj.fit === 'original' ? settings.defaultFit : effectiveAdj.fit;
  const effectiveFixed: FixedRatio = effectiveAdj.fixedRatio === 'original' && !useDerived
    ? settings.defaultFixedRatio
    : effectiveAdj.fixedRatio;
  const effectiveSpeed: VideoSpeed = effectiveAdj.speed ?? settings.defaultSpeed;

  const stageRatio = effectiveFixed === 'original' ? null : FIXED_RATIO_VALUES[effectiveFixed];
  const stageRect = fitRect(stageSize.width, stageSize.height, stageRatio);

  // ---- persistence helpers ----
  const savePosition = useCallback((sec: number, force = false) => {
    if (!settingsRef.current.resume) return;
    const ms = Math.max(0, Math.floor(sec * 1000));
    if (!force && Math.abs(ms - lastSavedMsRef.current) < 4000) return;
    lastSavedMsRef.current = ms;
    void setVideoResumePosition(item.id, ms).catch(() => undefined);
  }, [item.id]);

  const persistAdj = useCallback((next: VideoAdjustment) => {
    setAdj(next);
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      void setVideoAdjustment(item.id, next).catch(() => undefined);
    }, 300);
  }, [item.id]);

  // ---- player configuration from settings ----
  useEffect(() => {
    if (!settingsLoaded) return;
    player.loop = settings.loop;
    player.playbackRate = effectiveSpeed;
    try { player.bufferOptions = { preferredForwardBufferDuration: settings.forwardBufferSec }; } catch { /* older native build */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsLoaded, settings.loop, settings.forwardBufferSec, player]);
  useEffect(() => {
    if (!settingsLoaded || useGl) return;
    player.playbackRate = effectiveSpeed;
  }, [settingsLoaded, effectiveSpeed, useGl, player]);

  // CODEC warning for the error state (Phase 0 probe, cached).
  useEffect(() => {
    let alive = true;
    void codecWarningForMime(item.mime ?? undefined).then((w) => { if (alive) setCodecWarning(w); });
    return () => { alive = false; };
  }, [item.mime]);

  // ---- GL seek bridge ----
  const [glSeek, setGlSeek] = useState({ ms: 0, nonce: 0 });
  const seekGl = useCallback((sec: number) => {
    setGlSeek((cur) => ({ ms: Math.max(0, Math.round(sec * 1000)), nonce: cur.nonce + 1 }));
  }, []);

  const seekTo = useCallback((sec: number) => {
    const t = clamp(sec, 0, durationRef.current || sec);
    positionRef.current = t;
    setPosition(t);
    if (useGlRef.current) seekGl(t);
    else player.currentTime = t;
  }, [player, seekGl]);

  // Switching renderers: hand the current position to the other side.
  const wasGlRef = useRef(false);
  useEffect(() => {
    if (useGl && !wasGlRef.current) {
      seekGl(positionRef.current);
      player.pause();
    } else if (!useGl && wasGlRef.current) {
      player.currentTime = positionRef.current;
      if (wantPlaying && isActive) player.play();
    }
    wasGlRef.current = useGl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useGl]);

  // Resume once (expo path; GL gets it via the switch effect + seekGl below).
  useEffect(() => {
    if (!settingsLoaded || resumedRef.current || !settings.resume) return;
    const targetMs = adj.resumeMs;
    if (targetMs <= 2000) { resumedRef.current = true; return; }
    const dur = durationRef.current || (item.duration_ms ? item.duration_ms / 1000 : 0);
    if (dur > 0 && targetMs / 1000 >= dur - 2) { resumedRef.current = true; return; }
    resumedRef.current = true;
    const sec = targetMs / 1000;
    positionRef.current = sec;
    setPosition(sec);
    if (useGlRef.current) seekGl(sec);
    else player.currentTime = sec;
  }, [settingsLoaded, settings.resume, adj.resumeMs, item.duration_ms, player, seekGl]);

  const setOrientation = useCallback(async (toLandscape: boolean) => {
    setLandscape(toLandscape);
    try {
      const ScreenOrientation = await import('expo-screen-orientation');
      await ScreenOrientation.lockAsync(
        toLandscape
          ? ScreenOrientation.OrientationLock.LANDSCAPE
          : ScreenOrientation.OrientationLock.DEFAULT
      );
    } catch { /* module not linked yet — ignore */ }
  }, []);

  // Poll expo player position (GL path is event-driven).
  useEffect(() => {
    if (!isActive || useGl) return;
    const t = setInterval(() => {
      const pos = player.currentTime;
      positionRef.current = pos;
      setPosition(pos);
      if (player.duration > 0) { durationRef.current = player.duration; setDuration(player.duration); }
      setPlaying(player.playing);
      savePosition(pos);
      if (player.duration > 0 && pos >= player.duration - 0.3 && !player.loop) savePosition(0, true);
    }, 300);
    return () => clearInterval(t);
  }, [isActive, useGl, player, savePosition]);

  // Play/pause gate.
  useEffect(() => {
    if (!isActive || !uri) {
      if (!useGl) player.pause();
      // Player gate is an external-system sync (native player + GL prop).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWantPlaying(false);
      savePosition(positionRef.current, true);
      return;
    }
    if (settings.autoplay) setWantPlaying(true);
    if (!useGl) {
      if (settings.autoplay) player.play();
      else player.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, uri, useGl, settings.autoplay, settingsLoaded, player]);

  useEffect(() => {
    return () => {
      savePosition(positionRef.current, true);
      void setOrientation(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onGlPosition = useCallback((e: { nativeEvent: AdjustedPositionEvent }) => {
    const ev = e.nativeEvent;
    const sec = ev.positionMs / 1000;
    positionRef.current = sec;
    setPosition(sec);
    if (ev.durationMs > 0) { durationRef.current = ev.durationMs / 1000; setDuration(ev.durationMs / 1000); }
    setPlaying(ev.playing);
    savePosition(sec);
    if (ev.ended) savePosition(0, true);
  }, [savePosition]);

  const togglePlay = useCallback(() => {
    if (useGlRef.current) {
      setWantPlaying((w) => !w);
    } else {
      if (player.playing) player.pause();
      else player.play();
      setPlaying(player.playing);
    }
    if (!chromeVisible) onShowChrome?.();
  }, [player, chromeVisible, onShowChrome]);

  const seekBy = useCallback(
    (delta: number) => {
      const t = positionRef.current + delta;
      seekTo(t);
      flashHud({ kind: 'seek', value: t, label: `${delta > 0 ? '+' : ''}${delta}s` });
    },
    [seekTo, flashHud]
  );

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(effectiveSpeed) + 1) % SPEEDS.length];
    if (!useGl) player.playbackRate = next;
    persistAdj({ ...adjRef.current, speed: next });
    flashHud({ kind: 'seek', value: 0, label: `${next}×` });
  };

  const toggleMute = () => {
    const next = !muted;
    player.muted = next;
    setMuted(next);
    flashHud({ kind: 'vol', value: next ? 0 : volume, label: next ? 'Muted' : `${Math.round(volume * 100)}%` });
  };

  const updateAdj = useCallback((patch: Partial<VideoAdjustment>) => {
    persistAdj(sanitizeAdjustment({ ...adjRef.current, ...patch, preset: patch.preset ?? 'custom' }));
  }, [persistAdj]);

  const applyPreset = useCallback((name: string) => {
    const p = presetByName(name);
    persistAdj({
      ...adjRef.current, brightness: p.brightness, contrast: p.contrast,
      saturation: p.saturation, warmth: p.warmth, rotation: p.rotation,
      flipH: p.flipH, flipV: p.flipV, preset: p.name,
    });
  }, [persistAdj]);

  // Restore durable export status when the player remounts or another queue
  // subscriber advances the job. Completed outputs never need re-encoding.
  useEffect(() => {
    let alive = true;
    const applyJob = (job: Awaited<ReturnType<typeof getVideoTranscodeJob>>) => {
      if (!alive) return;
      if (!job) {
        setExportProgress(null);
        setExportError(null);
        return;
      }
      if (job.status === 'queued' || job.status === 'running') {
        setExportProgress(job.progress);
        setExportError(null);
      } else {
        setExportProgress(null);
        if (job.status === 'done') {
          setHasDerived(true);
          setExportError(null);
        } else if (job.status === 'failed') {
          setExportError(job.error ?? 'Export failed');
        }
      }
    };
    void getVideoTranscodeJob(item.id).then(applyJob).catch(() => undefined);
    const unsubscribe = subscribeVideoTranscodeJobs((jobs) => {
      applyJob(jobs.filter((job) => job.itemId === item.id).pop() ?? null);
    });
    return () => { alive = false; unsubscribe(); };
  }, [item.id, setHasDerived]);

  const exportCopy = useCallback(async () => {
    if (exportProgress != null) return;
    setExportProgress(0);
    setExportError(null);
    try {
      await transcodeVideoCopy(item, adjRef.current, {
        startMs: trimStartMs,
        endMs: trimEndMs,
        onProgress: (p) => setExportProgress(p),
      });
      setHasDerived(true);
      setUseDerived(true);
      setExportProgress(null);
      flashHud({ kind: 'seek', value: 0, label: 'Copy ready' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed';
      setExportProgress(null);
      setExportError(message);
      flashHud({ kind: 'seek', value: 0, label: message });
    }
  }, [exportProgress, item, trimStartMs, trimEndMs, flashHud, setHasDerived, setUseDerived]);

  const shareDerivedCopy = useCallback(async () => {
    try {
      const file = derivedFileFor(item);
      if (!file.exists) throw new Error('Adjusted copy is missing');
      await Sharing.shareAsync(file.uri, { mimeType: 'video/mp4', dialogTitle: 'Share adjusted video' });
    } catch (err) {
      flashHud({ kind: 'seek', value: 0, label: err instanceof Error ? err.message : 'Share failed' });
    }
  }, [item, flashHud]);

  const setTrimStart = () => {
    const ms = Math.max(0, Math.round(positionRef.current * 1000));
    const durationMs = Math.round(durationRef.current * 1000);
    if (durationMs > 0 && ms >= durationMs) {
      flashHud({ kind: 'seek', value: 0, label: 'Start must be before the video end' });
      return;
    }
    if (trimEndMs !== null && ms >= trimEndMs) {
      flashHud({ kind: 'seek', value: 0, label: 'Start must be before end' });
      return;
    }
    setTrimState((current) => ({ ...current, startMs: ms }));
  };

  const setTrimEnd = () => {
    const ms = Math.max(0, Math.round(positionRef.current * 1000));
    if (ms <= trimStartMs) {
      flashHud({ kind: 'seek', value: 0, label: 'End must be after start' });
      return;
    }
    setTrimState((current) => ({ ...current, endMs: ms }));
  };

  const retryPlayback = useCallback(() => {
    setGlError(null);
    if (useGlRef.current) { setGlKey((k) => k + 1); return; }
    if (uri) void player.replaceAsync(uri).catch(() => undefined);
    seekTo(0);
    player.play();
  }, [player, uri, seekTo]);

  // ---- gestures ----
  const seekStep = settings.seekStepSec;
  const swipeFraction = SWIPE_FRACTION[settings.swipeSensitivity];
  const gesture = useMemo(() => {
    const doubleTap = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .onEnd((e) => {
        if (e.x < width * 0.35) seekBy(-seekStep);
        else if (e.x > width * 0.65) seekBy(seekStep);
        else togglePlay();
      });

    const singleTap = Gesture.Tap()
      .runOnJS(true)
      .onEnd((_e, success) => {
        if (!success) return;
        onToggleChrome?.();
      });

    const horizontal = Gesture.Pan()
      .minDistance(8)
      .activeOffsetX([-12, 12])
      .failOffsetY([-12, 12])
      .runOnJS(true)
      .onStart(() => {
        scrubStart.current = positionRef.current;
        scrubTarget.current = positionRef.current;
        if (!chromeVisible) onShowChrome?.();
      })
      .onUpdate((e) => {
        if (zoom.value > 1.05) return;
        const dur = durationRef.current || duration;
        if (!dur) return;
        const delta = (e.translationX / Math.max(width, 1)) * dur * swipeFraction;
        const t = clamp(scrubStart.current + delta, 0, dur);
        scrubTarget.current = t;
        flashHud({
          kind: 'seek',
          value: t,
          label: `${delta >= 0 ? '+' : '-'}${Math.abs(Math.round(delta))}s`,
        });
      })
      .onEnd(() => {
        if (zoom.value <= 1.05) seekTo(scrubTarget.current);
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
      .onStart(() => { savedZoom.value = zoom.value; })
      .onUpdate((e) => { zoom.value = clamp(savedZoom.value * e.scale, 1, 4); })
      .onEnd(() => { if (zoom.value <= 1.02) zoom.value = withTiming(1); });

    return Gesture.Simultaneous(
      pinch,
      Gesture.Exclusive(horizontal, vertical),
      Gesture.Exclusive(doubleTap, singleTap),
    );
  }, [width, height, duration, seekBy, togglePlay, player, dim, zoom, savedZoom, flashHud, chromeVisible, onToggleChrome, onShowChrome, seekStep, swipeFraction, seekTo]);

  const { rotate, scaleX, scaleY } = adjustmentTransform(effectiveAdj);
  const videoStyle = useAnimatedStyle(() => ({
    transform: [{ rotate }, { scaleX }, { scaleY }, { scale: zoom.value }],
  }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.value }));

  const progress = duration > 0 ? clamp(position / duration, 0, 1) : 0;
  const expoErrorMessage = status === 'error'
    ? ((error as { message?: string } | undefined)?.message ?? 'This file could not be decoded.')
    : null;
  const showError = !uri || expoErrorMessage != null || glError != null;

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
      <View style={styles.stage} onLayout={(e) => setStageSize(e.nativeEvent.layout)}>
        <GestureDetector gesture={gesture}>
          <View style={[styles.fill, styles.stage]}>
            <View style={stageRatio ? { width: stageRect.width, height: stageRect.height, overflow: 'hidden' } : { width: '100%', height: '100%', overflow: 'hidden' }}>
            <Animated.View style={[styles.fill, videoStyle]}>
              {useGl && AdjustedVideoView ? (
                <AdjustedVideoView
                  key={glKey}
                  style={styles.fill}
                  sourceUri={uri}
                  playing={wantPlaying && isActive}
                  playbackRate={effectiveSpeed}
                  volume={muted ? 0 : volume}
                  muted={muted}
                  loop={settings.loop}
                  seekMs={glSeek.ms}
                  seekNonce={glSeek.nonce}
                  brightness={effectiveAdj.brightness}
                  contrast={effectiveAdj.contrast}
                  saturation={effectiveAdj.saturation}
                  warmth={effectiveAdj.warmth}
                  contentFit={effectiveFit}
                  bufferSec={settings.forwardBufferSec}
                  onPosition={onGlPosition}
                  onError={(e) => setGlError(e.nativeEvent.message ?? 'Playback error')}
                />
              ) : (
                <VideoView
                  player={player}
                  style={styles.fill}
                  contentFit={effectiveFit}
                  nativeControls={false}
                  allowsPictureInPicture={false}
                />
              )}
            </Animated.View>
            </View>
          </View>
        </GestureDetector>

          <Animated.View pointerEvents="none" style={[styles.fill, styles.dim, dimStyle]} />

          {showError ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={36} color={colors.danger} />
              <Text style={styles.errorTitle}>Can’t play this file</Text>
              <Text style={styles.errorText}>{glError ?? expoErrorMessage ?? 'Unknown playback error'}</Text>
              {codecWarning ? <Text style={styles.errorText}>{codecWarning}</Text> : null}
              {exportProgress != null ? <Text style={styles.errorText}>Transcoding… {Math.round(exportProgress * 100)}%</Text> : null}
              <View style={styles.errorActions}>
                <Pressable accessibilityRole="button" style={styles.errorBtn} onPress={retryPlayback}>
                  <Text style={styles.errorBtnText}>Retry</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={styles.errorBtn} onPress={() => void exportCopy()}>
                  <Text style={styles.errorBtnText}>Transcode a compatible copy</Text>
                </Pressable>
                {onDeleteRequest ? (
                  <Pressable accessibilityRole="button" style={styles.errorBtnDanger} onPress={onDeleteRequest}>
                    <Text style={styles.errorBtnText}>Delete file</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {!showError && chrome ? (
            <Pressable style={styles.centerBtn} onPress={togglePlay}>
              <Ionicons name={playing ? 'pause' : 'play'} size={34} color="#fff" />
            </Pressable>
          ) : null}

          {hud ? (
            <View style={styles.hud} pointerEvents="none">
              <Ionicons
                name={
                  hud.kind === 'bright'
                    ? 'sunny'
                    : hud.kind === 'vol'
                      ? volume === 0 || muted ? 'volume-mute' : 'volume-high'
                      : hud.label.startsWith('+') ? 'play-forward' : 'play-back'
                }
                size={20}
                color="#fff"
              />
              <Text style={styles.hudText}>{hud.label}</Text>
            </View>
          ) : null}

          {showAdjust && chrome && !showError ? (
            <View style={styles.adjustPanel}>
              <ScrollView showsVerticalScrollIndicator={false}>
                <Text style={styles.panelTitle}>Adjustments</Text>
                <Chip presseds={ADJUSTMENT_PRESETS.map((p) => p.label)} active={presetByName(adj.preset).label}
                  onPress={(label) => { const p = ADJUSTMENT_PRESETS.find((x) => x.label === label); if (p) applyPreset(p.name); }} />
                <SliderRow label={`Brightness ${adj.brightness.toFixed(2)}`} value={adj.brightness} min={-1} max={1} step={0.05} onChange={(v) => updateAdj({ brightness: v })} />
                <SliderRow label={`Contrast ${adj.contrast.toFixed(2)}`} value={adj.contrast} min={0.5} max={1.5} step={0.05} onChange={(v) => updateAdj({ contrast: v })} />
                <SliderRow label={`Saturation ${adj.saturation.toFixed(2)}`} value={adj.saturation} min={0} max={2} step={0.05} onChange={(v) => updateAdj({ saturation: v })} />
                <SliderRow label={`Warmth ${adj.warmth.toFixed(2)}`} value={adj.warmth} min={-1} max={1} step={0.05} onChange={(v) => updateAdj({ warmth: v })} />
                <Text style={styles.panelLabel}>Aspect</Text>
                <Chip presseds={['Original', 'Fill', 'Stretch']} active={adj.fit === 'original' ? 'Original' : adj.fit === 'cover' ? 'Fill' : 'Stretch'}
                  onPress={(label) => updateAdj({ fit: label === 'Original' ? 'original' : label === 'Fill' ? 'cover' : 'fill' })} />
                <Chip presseds={['Auto', '1:1', '4:3', '16:9', '21:9']} active={adj.fixedRatio === 'original' ? 'Auto' : adj.fixedRatio}
                  onPress={(label) => updateAdj({ fixedRatio: (label === 'Auto' ? 'original' : label) as FixedRatio })} />
                <View style={styles.panelRow}>
                  <PanelBtn label={`Rotate ${adj.rotation}°`} onPress={() => updateAdj({ rotation: ROTATIONS[(ROTATIONS.indexOf(adj.rotation) + 1) % ROTATIONS.length] })} />
                  <PanelBtn label={adj.flipH ? 'Flip H on' : 'Flip H'} onPress={() => updateAdj({ flipH: !adj.flipH })} />
                  <PanelBtn label={adj.flipV ? 'Flip V on' : 'Flip V'} onPress={() => updateAdj({ flipV: !adj.flipV })} />
                </View>
                <Text style={styles.panelLabel}>Trim export</Text>
                <View style={styles.panelRow}>
                  <PanelBtn label={`Start ${formatDuration(trimStartMs)}`} onPress={setTrimStart} />
                  <PanelBtn label={trimEndMs === null ? 'End: full video' : `End ${formatDuration(trimEndMs)}`} onPress={setTrimEnd} />
                  <PanelBtn label="Full video" onPress={() => setTrimState((current) => ({ ...current, startMs: 0, endMs: null }))} />
                </View>
                {trimActive ? (
                  <Text style={styles.panelHint}>
                    Export {formatDuration(trimStartMs)} – {trimEndMs === null ? 'source end' : formatDuration(trimEndMs)}; the original stays unchanged.
                  </Text>
                ) : null}
                <View style={styles.panelRow}>
                  <PanelBtn label="Reset" onPress={() => persistAdj(sanitizeAdjustment({ ...IDENTITY_ADJUSTMENT, resumeMs: adjRef.current.resumeMs }))} />
                  {hasDerived ? (
                    <>
                      <PanelBtn label={useDerived ? 'Showing adjusted copy' : 'Show adjusted copy'} onPress={() => setUseDerived((v) => !v)} />
                      <PanelBtn label="Share adjusted copy" onPress={() => void shareDerivedCopy()} />
                    </>
                  ) : null}
                  <PanelBtn
                    label={exportProgress != null
                      ? `Exporting ${Math.round(exportProgress * 100)}%`
                      : trimActive ? 'Export trimmed copy' : 'Export adjusted copy'}
                    onPress={() => void exportCopy()}
                  />
                </View>
                {exportError ? <Text style={styles.panelHint}>Export failed: {exportError}</Text> : null}
                {useDerived ? <Text style={styles.panelHint}>Playing the exported copy (adjustments baked in).</Text> : null}
              </ScrollView>
            </View>
          ) : null}

          {chrome && !showError ? (
            <View style={styles.bottom} pointerEvents="box-none">
              <View style={styles.row}>
                <Text style={styles.time}>{formatDuration(Math.round(position * 1000))}</Text>
                <SeekBar
                  progress={progress}
                  onSeek={(ratio) => seekTo(ratio * (durationRef.current || 0))}
                />
                <Text style={styles.time}>{formatDuration(Math.round(duration * 1000))}</Text>
              </View>
              <View style={styles.controls}>
                <ControlButton icon="play-back" label={`${seekStep}s`} onPress={() => seekBy(-seekStep)} />
                <ControlButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause' : 'Play'} onPress={togglePlay} />
                <ControlButton icon="play-forward" label={`${seekStep}s`} onPress={() => seekBy(seekStep)} />
                <ControlButton icon={muted ? 'volume-mute' : 'volume-high'} label={`${Math.round((muted ? 0 : volume) * 100)}%`} onPress={toggleMute} />
                <ControlButton icon="speedometer-outline" label={`${effectiveSpeed}×`} onPress={cycleSpeed} />
                <ControlButton icon="color-filter-outline" label="Adjust" onPress={() => setShowAdjust((v) => !v)} />
                <ControlButton
                  icon="scan-outline"
                  label="Rotate"
                  onPress={() => void setOrientation(!landscape)}
                />
              </View>
            </View>
          ) : null}
      </View>
    </View>
  );
}

function SliderRow({ label, value, min, max, step, onChange }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void;
}) {
  return (
    <View style={styles.sliderBlock}>
      <Text style={styles.panelLabel}>{label}</Text>
      <SimilaritySlider value={value} min={min} max={max} step={step} onChange={onChange} label={label} />
    </View>
  );
}

function Chip({ presseds, active, onPress }: { presseds: string[]; active: string; onPress: (label: string) => void }) {
  return (
    <View style={styles.chipRowWrap}>
      {presseds.map((label) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityState={{ selected: label === active }}
          style={[styles.chip, label === active && styles.chipOn]}
          onPress={() => onPress(label)}
        >
          <Text style={[styles.chipText, label === active && styles.chipTextOn]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function PanelBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" style={styles.panelBtn} onPress={onPress}>
      <Text style={styles.panelBtnText}>{label}</Text>
    </Pressable>
  );
}

function SeekBar({ progress, onSeek }: { progress: number; onSeek: (ratio: number) => void }) {
  const wRef = useRef(0);
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => { if (wRef.current > 0) onSeek(clamp(e.x / wRef.current, 0, 1)); })
        .onUpdate((e) => { if (wRef.current > 0) onSeek(clamp(e.x / wRef.current, 0, 1)); }),
    [onSeek]
  );
  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.trackHit}
        onLayout={(e) => { wRef.current = e.nativeEvent.layout.width; }}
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
  dim: { backgroundColor: '#000', zIndex: 1 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  missingText: { color: colors.textMuted, fontSize: 13 },
  centerBtn: {
    zIndex: 9,
    width: 68, height: 68, borderRadius: 34, backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center', justifyContent: 'center',
  },
  hud: {
    zIndex: 12,
    position: 'absolute', alignSelf: 'center', top: '42%', flexDirection: 'row',
    alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 8,
  },
  hudText: { color: '#fff', fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bottom: {
    zIndex: 10,
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.45)', gap: spacing.sm,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  time: { color: '#fff', fontSize: 11, fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'center' },
  trackHit: { flex: 1, height: 26, justifyContent: 'center' },
  track: {
    position: 'absolute', left: 0, right: 0, height: 4, borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  trackFill: { position: 'absolute', left: 0, height: 4, borderRadius: 2, backgroundColor: colors.accent },
  knob: {
    position: 'absolute', width: 13, height: 13, borderRadius: 7, marginLeft: -6,
    backgroundColor: '#fff',
  },
  controls: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  ctrl: { alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 4, minWidth: 48 },
  ctrlLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 10, fontWeight: '600' },
  errorBox: {
    zIndex: 13,
    position: 'absolute', alignSelf: 'center', maxWidth: '86%', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(10,10,12,0.82)', borderRadius: 16, padding: spacing.lg,
  },
  errorTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  errorText: { color: 'rgba(255,255,255,0.75)', fontSize: 12, textAlign: 'center' },
  errorActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.xs },
  errorBtn: { backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  errorBtnDanger: { backgroundColor: colors.danger, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  errorBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  adjustPanel: {
    zIndex: 11,
    position: 'absolute', left: spacing.md, right: spacing.md, bottom: 112,
    maxHeight: '52%', backgroundColor: 'rgba(10,10,12,0.88)', borderRadius: 16,
    padding: spacing.md, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)',
  },
  panelTitle: { color: '#fff', fontSize: 15, fontWeight: '700', marginBottom: spacing.sm },
  panelLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: '600', marginTop: spacing.sm, marginBottom: 4 },
  panelHint: { color: 'rgba(255,255,255,0.6)', fontSize: 11, marginTop: spacing.sm },
  panelRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  panelBtn: { backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  panelBtnText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  chipRowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginVertical: 4 },
  chip: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '600' },
  chipTextOn: { color: '#fff' },
  sliderBlock: { marginBottom: 2 },
});
