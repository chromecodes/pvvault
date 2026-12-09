import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requireOptionalNativeModule } from 'expo';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';

/**
 * Gate shown before the vault renders. Unlocks with biometrics or the device
 * passcode (`expo-local-authentication`). If the module isn't linked yet, or the
 * device has no enrolled credential, it unlocks rather than trapping the user.
 */
export function AppLock({ onUnlock }: { onUnlock: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const authenticate = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      // Bail out before importing if the native module isn't in this build —
      // otherwise the import itself throws when the module is missing.
      if (!requireOptionalNativeModule('ExpoLocalAuthentication')) {
        onUnlock();
        return;
      }
      const LocalAuth = await import('expo-local-authentication');
      const hasHardware = await LocalAuth.hasHardwareAsync();
      const enrolled = await LocalAuth.isEnrolledAsync();
      if (!hasHardware || !enrolled) {
        onUnlock();
        return;
      }
      const res = await LocalAuth.authenticateAsync({
        promptMessage: 'Unlock PVVault',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
      });
      if (res.success) onUnlock();
      else setError('Authentication failed — try again');
    } catch {
      // Module not linked / no auth available: never trap the user out.
      onUnlock();
    } finally {
      setBusy(false);
    }
  }, [onUnlock]);

  useEffect(() => {
    // Defer so the async prompt never setStates synchronously inside the effect.
    const t = setTimeout(() => void authenticate(), 0);
    return () => clearTimeout(t);
  }, [authenticate]);

  return (
    <View style={styles.screen}>
      <View style={styles.iconWrap}>
        <Ionicons name="lock-closed" size={38} color={colors.accent} />
      </View>
      <Text style={styles.title}>PVVault is locked</Text>
      <Text style={styles.subtitle}>Unlock with your fingerprint or device passcode.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {busy ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
      ) : (
        <Pressable style={styles.btn} onPress={() => void authenticate()}>
          <Ionicons name="finger-print" size={18} color="#fff" />
          <Text style={styles.btnText}>Unlock</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = createThemedStyles({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    gap: spacing.sm,
  },
  iconWrap: {
    width: 84,
    height: 84,
    borderRadius: 24,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: { color: colors.text, fontSize: 20, fontWeight: '800' },
  subtitle: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  error: { color: colors.danger, fontSize: 13, marginTop: spacing.sm },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xxl,
    paddingVertical: 12,
    marginTop: spacing.xl,
  },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
