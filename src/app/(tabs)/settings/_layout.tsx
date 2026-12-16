import { Stack } from 'expo-router';
import { useThemePalette } from '@/lib/theme';

/** Settings hub and focused detail screens; the outer tab bar stays visible. */
export default function SettingsLayout() {
  const palette = useThemePalette();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: palette.bg },
        animation: 'slide_from_right',
        gestureEnabled: true,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Settings' }} />
      <Stack.Screen name="appearance" options={{ title: 'Appearance' }} />
      <Stack.Screen name="library" options={{ title: 'Library & stories' }} />
      <Stack.Screen name="enhance" options={{ title: 'Enhance' }} />
      <Stack.Screen name="privacy" options={{ title: 'Privacy & backup' }} />
      <Stack.Screen name="storage" options={{ title: 'Storage' }} />
      <Stack.Screen name="system" options={{ title: 'System & about' }} />
      <Stack.Screen name="video" options={{ title: 'Video' }} />
      <Stack.Screen name="image" options={{ title: 'Image' }} />
    </Stack>
  );
}
