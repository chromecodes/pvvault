import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as ScreenCapture from 'expo-screen-capture';
import { BACKUP_MIME, exportVaultBackup, restoreVaultBackup } from '@/lib/backup';
import { applyCapturePolicy } from '@/lib/screen-capture-policy';
import { loadPrefs, useStoriesStore, useVaultStore } from '@/lib/store';
import { ensureVaultDirs, wipeVault } from '@/lib/vault';
import { colors } from '@/lib/theme';
import { TextInputModal } from '@/components/TextInputModal';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { SecurityRow, SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function PrivacySettings() {
  const bump = useVaultStore((state) => state.bump);
  const appLock = useVaultStore((state) => state.appLock);
  const setAppLock = useVaultStore((state) => state.setAppLock);
  const preventScreenCapture = useVaultStore((state) => state.preventScreenCapture);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [passMode, setPassMode] = useState<'export' | 'restore' | null>(null);
  const [restoreUri, setRestoreUri] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  // Native first, persist after. A failed native call must never store a
  // less-secure value. OFF requires confirmation in the toggle handler below.
  const setCaptureProtection = async (protect: boolean) => {
    if (captureBusy) return;
    setCaptureBusy(true);
    try {
      const result = await applyCapturePolicy(!protect, ScreenCapture);
      if (!result.ok) {
        Alert.alert(
          'Capture setting failed',
          protect
            ? 'Screenshot protection could not be applied. Protection stays on.'
            : 'Capture could not be enabled. Protection stays on.'
        );
        return;
      }
      useVaultStore.getState().setPreventScreenCapture(protect);
    } finally {
      setCaptureBusy(false);
    }
  };

  const onPreventCaptureToggle = (want: boolean) => {
    if (captureBusy) return;
    if (want) {
      void setCaptureProtection(true);
      return;
    }
    Alert.alert(
      'Allow screenshots and recordings?',
      'Other apps and people with access to this device may capture vault media. Your recents preview will also become visible.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Allow capture', style: 'destructive', onPress: () => void setCaptureProtection(false) },
      ]
    );
  };

  const onRestorePick = async () => {
    try {
      const picked = await File.pickFileAsync();
      if (picked.canceled || !picked.result) return;
      setRestoreUri(picked.result.uri);
      setPassMode('restore');
    } catch (error) {
      Alert.alert('Restore failed', String(error instanceof Error ? error.message : error));
    }
  };

  const onPassphrase = (pass: string) => {
    const mode = passMode;
    setPassMode(null);
    void (async () => {
      setBackupBusy(true);
      try {
        if (mode === 'export') {
          const uri = await exportVaultBackup(pass);
          if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(uri, { mimeType: BACKUP_MIME, dialogTitle: 'Save vault backup' });
          } else {
            Alert.alert('Backup created', uri);
          }
        } else if (mode === 'restore' && restoreUri) {
          const count = await restoreVaultBackup(restoreUri, pass);
          useStoriesStore.getState().reset();
          // Rehydrate restored preferences; restoreBackupData deliberately keeps
          // this device's capture setting untouched.
          await loadPrefs();
          bump();
          Alert.alert('Restore complete', `${count} item${count === 1 ? '' : 's'} restored.`);
        }
      } catch (error) {
        Alert.alert(mode === 'export' ? 'Export failed' : 'Restore failed', String(error instanceof Error ? error.message : error));
      } finally {
        setBackupBusy(false);
        setRestoreUri(null);
      }
    })();
  };

  const onWipeVault = () => {
    Alert.alert('Delete entire vault?', 'Every file and all metadata will be permanently destroyed. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Continue', style: 'destructive', onPress: () => {
          Alert.alert('Are you absolutely sure?', 'There is no recovery. Everything will be lost.', [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete everything', style: 'destructive', onPress: () => {
                void (async () => {
                  setBusy(true);
                  try {
                    // wipeVault owns the whole procedure (cancel writers →
                    // DB clear → immediate UI bump → files/cache). It must
                    // not be preceded by per-item listing/deletion here.
                    await wipeVault(() => {
                      useStoriesStore.getState().reset();
                      bump();
                    });
                    useStoriesStore.getState().reset();
                    ensureVaultDirs();
                    bump();
                    Alert.alert('Vault deleted', 'The vault is now empty.');
                  } catch (e) {
                    Alert.alert('Delete failed', String(e instanceof Error ? e.message : e));
                  } finally {
                    setBusy(false);
                  }
                })();
              },
            },
          ]);
        },
      },
    ]);
  };

  return (
    <>
      <SettingsDetailScreen title="Privacy & backup" subtitle="App lock, capture privacy and vault data" busy={busy} busyLabel="Deleting vault…">
        <SettingsGroup title="Screen privacy" icon="eye-off-outline">
          <View style={styles.lockRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.lockLabel}>Prevent screenshots & recording</Text>
              <Text style={styles.fieldHint}>{preventScreenCapture ? 'Screenshots, screen recordings and recents previews are blocked.' : 'Vault content can appear in screenshots, recordings and recents.'}</Text>
            </View>
            {captureBusy ? <ActivityIndicator size="small" color={colors.accent} /> : (
              <Switch
                accessibilityLabel="Prevent screenshots and recording"
                value={preventScreenCapture}
                onValueChange={onPreventCaptureToggle}
                trackColor={{ true: colors.accent, false: colors.line }}
                thumbColor={colors.onAccent}
              />
            )}
          </View>
          <SecurityRow
            icon={preventScreenCapture ? 'eye-off-outline' : 'eye-outline'}
            tone={preventScreenCapture ? 'ok' : 'warning'}
            text={preventScreenCapture ? 'Screenshots and recents preview blocked' : 'Screenshots and recents preview allowed'}
          />
        </SettingsGroup>

        <SettingsGroup title="Vault security" icon="shield-half-outline">
          <View style={styles.lockRow}>
            <Ionicons name={appLock ? 'lock-closed-outline' : 'lock-open-outline'} size={17} color={colors.textMuted} />
            <Text style={styles.lockLabel}>Require unlock on launch & return</Text>
            <Switch accessibilityLabel="Require unlock on launch and return" value={appLock} onValueChange={setAppLock} trackColor={{ true: colors.accent, false: colors.line }} thumbColor={colors.onAccent} />
          </View>
          <SecurityRow icon="shield-checkmark-outline" text="Files stay in the app's private sandbox" />
          <SecurityRow icon="lock-closed-outline" text="Metadata database encrypted (SQLCipher)" />
          <SecurityRow icon="cloud-offline-outline" text="Android auto-backup disabled" />
          <SecurityRow
            icon="finger-print-outline"
            tone={appLock ? 'ok' : 'warning'}
            text={appLock ? 'App lock with PIN / biometrics' : 'App lock off — no unlock check on launch or return'}
          />
        </SettingsGroup>

        <SettingsGroup title="Encrypted backup" icon="cloud-upload-outline">
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: backupBusy, busy: backupBusy }} style={styles.baRow} onPress={() => setPassMode('export')} disabled={backupBusy}>
            <Ionicons name="cloud-upload-outline" size={20} color={colors.accent} />
            <View style={styles.baBody}><Text style={styles.baTitle}>Export encrypted backup</Text><Text style={styles.baSub}>Passphrase-protected .pvvault file</Text></View>
            <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: backupBusy, busy: backupBusy }} style={styles.baRow} onPress={() => void onRestorePick()} disabled={backupBusy}>
            <Ionicons name="cloud-download-outline" size={20} color={colors.accent} />
            <View style={styles.baBody}><Text style={styles.baTitle}>Restore from backup</Text><Text style={styles.baSub}>Merge items, folders and settings; capture privacy stays on this device</Text></View>
            <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
          </Pressable>
          <Text style={styles.baNote}>The passphrase encrypts the file (AES-256-GCM). Keep it safe — without it the backup cannot be restored.</Text>
        </SettingsGroup>

        <SettingsGroup title="Danger zone" icon="warning-outline">
          <Pressable accessibilityRole="button" style={({ pressed }) => [styles.danger, pressed && { opacity: 0.8 }]} onPress={onWipeVault}>
            <View style={styles.dangerIcon}><Ionicons name="warning-outline" size={20} color={colors.danger} /></View>
            <View style={styles.dangerBody}><Text style={styles.dangerTitle}>Delete entire vault</Text><Text style={styles.dangerSub}>Permanently removes every file and all metadata</Text></View>
            <Ionicons name="chevron-forward" size={18} color={colors.danger} />
          </Pressable>
        </SettingsGroup>
      </SettingsDetailScreen>

      {passMode ? (
        <TextInputModal
          title={passMode === 'export' ? 'Set a backup passphrase' : 'Enter backup passphrase'}
          description="Used to encrypt / decrypt the backup. It cannot be recovered if lost."
          placeholder="Passphrase"
          secure
          submitLabel={passMode === 'export' ? 'Export' : 'Restore'}
          onClose={() => { setPassMode(null); setRestoreUri(null); }}
          onSubmit={onPassphrase}
        />
      ) : null}
    </>
  );
}
