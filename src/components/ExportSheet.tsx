import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSheetMotion } from './motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useVaultStore } from '@/lib/store';
import { importFiles } from '@/lib/vault';
import {
  canSaveStoryToFolder,
  prepareStoryVideo,
  saveStoryVideoToFolder,
  shareStoryVideo,
  storyExportFileName,
} from '@/lib/story-export';
import { colors, radius, shadow, spacing, createThemedStyles} from '@/lib/theme';
import type { Story } from '@/lib/types';

type Phase = 'options' | 'working' | 'saved';

/**
 * Bottom sheet to export a story as an MP4: render it (cache-aware), then save
 * it into the app's own Videos, write it to a device folder (Android SAF), or
 * share it via the system sheet.
 */
export function ExportSheet({
  visible,
  story,
  onClose,
}: {
  visible: boolean;
  story: Story;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const fps = useVaultStore((s) => s.storyFps);
  const fit = useVaultStore((s) => s.storyFit);
  const bump = useVaultStore((s) => s.bump);

  const [phase, setPhase] = useState<Phase>('options');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  // The sheet is mounted only while open (see call sites), so state starts fresh
  // each time; this only guards against setState after unmount.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const run = async (action: 'app' | 'save' | 'share') => {
    setError(null);
    setPhase('working');
    setProgress(0);
    setStatus('Rendering video…');
    try {
      const uri = await prepareStoryVideo(story, {
        fps,
        fit,
        onProgress: (p) => {
          if (aliveRef.current) setProgress(p);
        },
      });

      if (action === 'app') {
        setStatus('Saving to Videos…');
        const summary = await importFiles([
          {
            uri,
            name: storyExportFileName(story),
            mediaType: 'video',
            mimeType: 'video/mp4',
            folderId: null,
          },
        ]);
        if (!aliveRef.current) return;
        if (summary.imported < 1) throw new Error('Could not save the video into the app');
        bump();
        setPhase('saved');
        setStatus('Saved to Videos');
        return;
      }

      if (action === 'save' && canSaveStoryToFolder()) {
        setStatus('Choose a folder…');
        const saved = await saveStoryVideoToFolder(uri, storyExportFileName(story));
        if (!aliveRef.current) return;
        if (saved) {
          setPhase('saved');
          setStatus('Saved to your device');
        } else {
          setPhase('options');
          setStatus(null);
        }
        return;
      }

      setStatus('Opening share sheet…');
      await shareStoryVideo(uri, story.title);
      if (aliveRef.current) onClose();
    } catch (e) {
      if (aliveRef.current) {
        setPhase('options');
        setError(e instanceof Error ? e.message : 'Export failed');
      }
    } finally {
      if (aliveRef.current) setStatus(null);
    }
  };

  const saveLabel = canSaveStoryToFolder() ? 'Save to device' : 'Save to Files';
  const working = phase === 'working';
  const pct = Math.round(progress * 100);
  const motion = useSheetMotion(onClose, working);

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={motion.close}>
      <Animated.View style={[styles.backdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} />
        <Animated.View
          style={[styles.sheet, motion.sheetStyle, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}
        >
          <View style={styles.handle} />

          <View style={styles.head}>
            <View style={styles.headIcon}>
              <Ionicons name="film-outline" size={20} color={colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Export video</Text>
              <Text numberOfLines={1} style={styles.subtitle}>
                {story.title} · {story.items.length} frames · {fps} fps
              </Text>
            </View>
            <Pressable hitSlop={10} onPress={motion.close} disabled={working} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={working ? colors.textFaint : colors.textMuted} />
            </Pressable>
          </View>

          {phase === 'saved' ? (
            <View style={styles.doneWrap}>
              <Ionicons name="checkmark-circle" size={40} color={colors.ok} />
              <Text style={styles.doneText}>{status ?? 'Saved to your device'}</Text>
              <Pressable style={styles.primaryBtn} onPress={motion.close}>
                <Text style={styles.primaryBtnText}>Done</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <Pressable
                style={[styles.option, working && styles.optionDisabled]}
                onPress={() => void run('app')}
                disabled={working}
              >
                <View style={styles.optionIcon}>
                  <Ionicons name="albums-outline" size={20} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.optionTitle}>Save to Videos</Text>
                  <Text style={styles.optionSub}>Keep it inside the app, playable from the Videos tab</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>

              <Pressable
                style={[styles.option, working && styles.optionDisabled]}
                onPress={() => void run('save')}
                disabled={working}
              >
                <View style={styles.optionIcon}>
                  <Ionicons name="download-outline" size={20} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.optionTitle}>{saveLabel}</Text>
                  <Text style={styles.optionSub}>
                    {canSaveStoryToFolder()
                      ? 'Pick a folder — a standard .mp4 is written there'
                      : 'Uses the system save / share sheet'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>

              <Pressable
                style={[styles.option, working && styles.optionDisabled]}
                onPress={() => void run('share')}
                disabled={working}
              >
                <View style={styles.optionIcon}>
                  <Ionicons name="share-social-outline" size={20} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.optionTitle}>Share</Text>
                  <Text style={styles.optionSub}>Send to an app, Drive, or chat</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>

              {working ? (
                <View style={styles.working}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={styles.workingText}>
                    {status ?? 'Working…'}
                    {progress > 0 ? `  ${pct}%` : ''}
                  </Text>
                </View>
              ) : null}

              {error ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}
            </>
          )}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = createThemedStyles({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surfaceElevated,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    ...shadow.sheet,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: spacing.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.xs },
  headIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  closeBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
  },
  optionDisabled: { opacity: 0.5 },
  optionIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  optionSub: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  working: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
  },
  workingText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.xs },
  errorText: { color: colors.danger, fontSize: 12, flex: 1 },
  doneWrap: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.lg },
  doneText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xxl,
    paddingVertical: 11,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
