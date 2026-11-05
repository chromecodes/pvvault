import '@/lib/polyfills';
import 'react-native-gesture-handler';

import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { ensureVaultDirs } from '@/lib/vault';
import { ensureCacheDirs, wipeCache } from '@/lib/cache';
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
        ensureCacheDirs();
        await getDb(); // opens SQLCipher DB, verifies key, migrates
        await loadPrefs();
      } catch (e) {
        console.error('Vault init failed:', e);
      }
      setReady(true);
      SplashScreen.hideAsync();
    })();

    // Decrypted media must never linger: wipe plaintext cache on background.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        void wipeCache();
      }
    });

    // Warm up the similarity index in the background after launch.
    const backfillTimer = setTimeout(() => {
      void backfillEmbeddings().then(() => {
        useVaultStore.getState().bump();
      });
    }, 2500);
    return () => {
      sub.remove();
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
