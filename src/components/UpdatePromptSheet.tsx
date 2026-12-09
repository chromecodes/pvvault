import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { downloadAndInstallApk } from '@/lib/apk-updates';
import { useVaultStore } from '@/lib/store';
import { colors, radius, spacing, shadow, createThemedStyles } from '@/lib/theme';

/**
 * Slide-up update prompt shown on app open when the standalone-APK update
 * check finds a newer version. Renders the release notes (changelog) from the
 * update manifest and offers in-place download + install (SHA-256 verified,
 * then Android's installer takes over). "Not now" persists the dismissed
 * version so the same release never nags again — a newer versionCode will.
 */
export function UpdatePromptSheet() {
  const pendingApkUpdate = useVaultStore((s) => s.pendingApkUpdate);
  const setPendingApkUpdate = useVaultStore((s) => s.setPendingApkUpdate);
  const dismissedApkVersionCode = useVaultStore((s) => s.dismissedApkVersionCode);
  const setDismissedApkVersionCode = useVaultStore((s) => s.setDismissedApkVersionCode);

  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const manifest = pendingApkUpdate;

  // Hide once the user dismisses this exact version (a newer one will re-show).
  const dismissed = !!manifest && manifest.versionCode <= dismissedApkVersionCode;
  if (!manifest || dismissed) return null;

  const onDownload = () => {
    if (!manifest) return;
    setDownloading(true);
    setError(null);
    setProgress(0);
    void (async () => {
      try {
        await downloadAndInstallApk(manifest, setProgress);
        // Hand-off done: Android's installer is now over the app. Drop the
        // pending manifest so the sheet does not re-appear on return; Settings
        // can always re-check.
        setPendingApkUpdate(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setDownloading(false);
        setProgress(null);
      }
    })();
  };

  const onNotNow = () => {
    if (manifest) setDismissedApkVersionCode(manifest.versionCode);
  };

  const pct = progress != null ? Math.round(progress * 100) : null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onNotNow} statusBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={downloading ? undefined : onNotNow} />
        <View style={styles.sheet}>
          <View style={styles.grabber} />
          <View style={styles.headerRow}>
            <View style={styles.badge}>
              <Ionicons name="arrow-down-circle" size={18} color={colors.accent} />
            </View>
            <View style={styles.headerText}>
              <Text style={styles.title}>Update available</Text>
              <Text style={styles.version}>
                Version {manifest?.versionName} (build {manifest?.versionCode})
              </Text>
            </View>
          </View>

          {manifest?.notes ? (
            <ScrollView style={styles.notesWrap} nestedScrollEnabled>
              <Text style={styles.notes}>{manifest.notes}</Text>
            </ScrollView>
          ) : null}

          {downloading ? (
            <View style={styles.progressRow}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.progressText}>
                {pct != null ? `Downloading update… ${pct}%` : 'Downloading update…'}
              </Text>
            </View>
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Text style={styles.note}>Verified with SHA-256 before install · stored on device only</Text>

          <View style={styles.buttons}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={onNotNow} disabled={downloading}>
              <Text style={styles.btnGhostText}>Not now</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.btn, styles.btnPrimary, pressed && { opacity: 0.85 }]}
              onPress={onDownload}
              disabled={downloading}
            >
              <Ionicons name="download-outline" size={16} color="#fff" />
              <Text style={styles.btnPrimaryText}>Download update</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = createThemedStyles({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  backdropTouch: { flex: 1 },
  sheet: {
    backgroundColor: colors.surfaceElevated,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    gap: spacing.md,
    ...shadow.sheet,
  },
  grabber: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: spacing.xs,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  badge: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: { flex: 1, gap: 1 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  version: { color: colors.textMuted, fontSize: 12 },
  notesWrap: { maxHeight: 180 },
  notes: { color: colors.text, fontSize: 13, lineHeight: 19 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  progressText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  error: { color: colors.danger, fontSize: 12 },
  note: { color: colors.textMuted, fontSize: 11 },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: radius.pill,
  },
  btnGhost: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  btnGhostText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  btnPrimary: { backgroundColor: colors.accent },
  btnPrimaryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
