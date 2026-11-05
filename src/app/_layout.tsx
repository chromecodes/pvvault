import '@/lib/polyfills';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { useEffect, useState } from 'react';
import { Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { backfillFrames, ensureVaultDirs, migrateEncryptedFilesToPlain } from '@/lib/vault';
import { getDb } from '@/lib/db';
import { loadPrefs, useVaultStore } from '@/lib/store';
import { backfillEmbeddings } from '@/lib/embeddings';
import { VaultDarkTheme, colors } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // FLAG_SECURE: no screenshots, no screen recording, blank recents preview.
  usePreventScreenCapture();

  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        ensureVaultDirs();
        await getDb(); // opens SQLCipher DB, verifies key, migrates schema
        await migrateEncryptedFilesToPlain(); // one-time: legacy AES files -> originals
        await loadPrefs();
      } catch (e) {
        console.error('Vault init failed:', e);
      }
      setReady(true);
      SplashScreen.hideAsync();
    })();

    // Warm up the similarity index in the background after launch.
    const backfillTimer = setTimeout(() => {
      void backfillEmbeddings()
        .then(() => backfillFrames())
        .then(() => {
          useVaultStore.getState().bump();
        });
    }, 2500);
    return () => {
      clearTimeout(backfillTimer);
    };
  }, []);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={VaultDarkTheme}>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="(tabs)" />
        </Stack>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
