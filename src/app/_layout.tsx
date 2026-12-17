import '@/lib/polyfills';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { Stack, ThemeProvider, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import {
  allowScreenCaptureAsync,
  preventScreenCaptureAsync,
} from 'expo-screen-capture';
import { Ionicons } from '@expo/vector-icons';
import { ensureVaultDirs, migrateEncryptedFilesToPlain } from '@/lib/vault';
import {
  cancelSearchIndexBackfill,
  getDb,
  resumeSearchIndexBackfill,
} from '@/lib/db';
import { flushPendingPrefs, loadPrefs, useStoriesStore, useVaultStore } from '@/lib/store';
import { checkForApkUpdate } from '@/lib/apk-updates';
import { resumeQueue, runEmbeddingSweep } from '@/lib/import-queue';
import { resumeUpscaleQueue } from '@/lib/upscale-queue';
import { resumeVideoTranscodeQueue } from '@/lib/video-transcode-queue';
import { enforceCacheLimit } from '@/lib/storage-usage';
import { diag, initDiagnostics, setDiagRoute } from '@/lib/diag-log';
import { isKeepAliveRunning, syncKeepAliveState } from '@/lib/background-keepalive';
import { initMemoryLimiter } from '@/lib/memory-limiter';
import { AppLock } from '@/components/AppLock';
import { ImportQueueBanner } from '@/components/ImportQueueBanner';
import { EnhanceQueueBanner } from '@/components/EnhanceQueueBanner';
import { UpdatePromptSheet } from '@/components/UpdatePromptSheet';
import { VaultDarkTheme, colors, radius, spacing, createThemedStyles, useThemePalette } from '@/lib/theme';
import { CAPTURE_POLICY_KEY } from '@/lib/screen-capture-policy';

SplashScreen.preventAutoHideAsync();

/**
 * 1.2.7 fail-closed startup: engage FLAG_SECURE as early as possible, before
 * any async preference work, so splash, lock screen and the first vault render
 * are never capturable. This call can be a no-op while the activity is still
 * attaching (the module resolves the flag against the current activity), so
 * the boot sequence re-asserts the stored policy after loadPrefs() — the call
 * is idempotent and cheap.
 */
void preventScreenCaptureAsync(CAPTURE_POLICY_KEY).catch(() => {
  // Boot reconcile below retries; nothing insecure is assumed in the meantime.
});

export default function RootLayout() {

  // Flight recorder: track which screen the user is on (attached to every
  // diagnostic entry, so a crash report names the screen it happened on).
  const pathname = usePathname();
  useEffect(() => {
    setDiagRoute(pathname || '(root)');
  }, [pathname]);

  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(true);
  const appLock = useVaultStore((s) => s.appLock);
  const palette = useThemePalette();
  const navTheme = useMemo(
    () => ({
      ...VaultDarkTheme,
      colors: {
        ...VaultDarkTheme.colors,
        primary: palette.accent,
        background: palette.bg,
        card: palette.surface,
        text: palette.text,
        border: palette.line,
        notification: palette.accent,
      },
    }),
    [palette]
  );

  useEffect(() => {
    (async () => {
      try {
        ensureVaultDirs();
        await getDb(); // opens SQLCipher DB, verifies key, migrates schema
        await initDiagnostics(); // flight recorder: heartbeats, lifecycle, crashes
        initMemoryLimiter(); // memory-warning listener for the heavy-work limiter
        await migrateEncryptedFilesToPlain(); // one-time: legacy AES files -> originals
        await loadPrefs();
        // Reconcile the capture policy with the user's stored choice (1.2.7).
        // The early module-scope call can silently fail when no activity is
        // attached yet, so the stored ON state is re-asserted here (idempotent)
        // rather than assumed; a stored OFF releases the flag. AppState cycles
        // and root re-renders never re-run this: the Android window flag
        // persists for the process, so there is no flicker and no fighting
        // the setting.
        const storedProtect = useVaultStore.getState().preventScreenCapture;
        try {
          if (storedProtect) {
            await preventScreenCaptureAsync(CAPTURE_POLICY_KEY);
          } else {
            await allowScreenCaptureAsync(CAPTURE_POLICY_KEY);
          }
        } catch (e) {
          diag.warn('boot', `capture policy reconcile failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        // Hydrate the persisted story build in the background so the tab and
        // story routes render from cache without waiting for a rebuild.
        void useStoriesStore.getState().ensureLoaded();
        // Restart any background zip imports left unfinished by a previous run.
        void resumeQueue();
        // v1.2: same for the batch upscale queue (re-queues crash orphans,
        // skips outputs already on disk, idles outside the run window).
        void resumeUpscaleQueue();
        // 1.4.2: resume durable video exports left unfinished by process death.
        void resumeVideoTranscodeQueue();
        // Trim managed caches to the user's Storage limit (best-effort).
        void enforceCacheLimit().catch(() => {});
        // Drain the search FTS backfill in yielded chunks (no-op when done).
        void resumeSearchIndexBackfill();
      } catch (e) {
        diag.error('boot', `vault init failed: ${e instanceof Error ? e.message : String(e)}`);
        console.error('Vault init failed:', e);
      }
      setReady(true);
      SplashScreen.hideAsync();
    })();

    // Resume the similarity index after launch — via the queue's visible
    // sweep so the banner shows progress (thousands of images take many
    // minutes; the sweep holds the foreground service, so it also keeps
    // indexing while backgrounded).
    const backfillTimer = setTimeout(() => {
      void runEmbeddingSweep();
    }, 2500);

    // Non-blocking launch-time APK update check (slide-up prompt if available).
    const updateTimer = setTimeout(() => {
      void checkForApkUpdate()
        .then((result) => {
          if (result.available && result.manifest) {
            useVaultStore.setState({ pendingApkUpdate: result.manifest });
          }
        })
        .catch(() => {
          // Offline or unconfigured: standalone updates stay manual in Settings.
        });
    }, 2500);
    return () => {
      clearTimeout(backfillTimer);
      clearTimeout(updateTimer);
    };
  }, []);

  // Re-lock when the app goes to the background (vault behaviour); re-check for
  // updates when it returns to the foreground so the prompt stays fresh.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && useVaultStore.getState().appLock) setLocked(true);
      if (state !== 'active') {
        // Persist any queued pref writes before Android can kill the process.
        void flushPendingPrefs();
      }
      if (state === 'background') {
        // The search backfill pauses at its next batch boundary unless the
        // foreground service is holding the process up — then it keeps
        // indexing in the background (resumable rowid cursor either way).
        if (!isKeepAliveRunning()) cancelSearchIndexBackfill();
      }
      if (state === 'active') {
        void syncKeepAliveState();
        void resumeSearchIndexBackfill();
        void checkForApkUpdate()
          .then((result) => {
            if (result.available && result.manifest) {
              useVaultStore.setState({ pendingApkUpdate: result.manifest });
            }
          })
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, []);

  if (!ready) return null;

  if (locked && appLock) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <StatusBar style="light" />
        <AppLock onUnlock={() => setLocked(false)} />
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={navTheme}>
        <StatusBar style="light" />
        <View style={{ flex: 1 }}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.bg },
              animation: 'slide_from_right',
              animationDuration: 240,
              gestureEnabled: true,
            }}
          >
            <Stack.Screen name="(tabs)" />
          </Stack>
          {/* Floating background-import status; visible on every screen. */}
          <ImportQueueBanner />
          {/* v1.2: batch-enhance status — same pattern, tile-count progress. */}
          <EnhanceQueueBanner />
          {/* Slide-up update prompt with changelog + download. */}
          <UpdatePromptSheet />
        </View>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

/** Route-level error boundary (expo-router renders this for the root segment). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.err}>
      <Ionicons name="warning-outline" size={44} color={colors.danger} />
      <Text style={styles.errTitle}>Something went wrong</Text>
      <Text style={styles.errMsg}>{error.message}</Text>
      <Pressable style={styles.errBtn} onPress={() => void retry()}>
        <Text style={styles.errBtnText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = createThemedStyles({
  err: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xxl,
  },
  errTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  errMsg: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  errBtn: {
    marginTop: spacing.lg,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xxl,
    paddingVertical: 10,
  },
  errBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
