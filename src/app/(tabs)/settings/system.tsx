import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import { exportDiagnostics, saveDiagnosticsToExternalFile } from '@/lib/diag-log';
import { openBatteryExemption, openNotificationSettings } from '@/lib/background-keepalive';
import { checkForAppUpdate, downloadAndApplyAppUpdate, getUpdateStatus } from '@/lib/updates';
import {
  checkForApkUpdate, downloadAndInstallApk, getApkManifestUrl, getNativeVersionInfo,
  openInstallPermissionSettings, type ApkUpdateManifest,
} from '@/lib/apk-updates';
import { useVaultStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import { TextInputModal } from '@/components/TextInputModal';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function SystemSettings() {
  const [updateStatus, setUpdateStatus] = useState<{ enabled: boolean; runtimeVersion: string | null } | null>(null);
  const [updateBusy, setUpdateBusy] = useState<'check' | 'download' | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [apkVersion, setApkVersion] = useState<{ versionCode: number; versionName: string } | null>(null);
  const [apkManifest, setApkManifest] = useState<ApkUpdateManifest | null>(null);
  const [apkBusy, setApkBusy] = useState<'check' | 'download' | null>(null);
  const [apkMessage, setApkMessage] = useState<string | null>(null);
  const [apkProgress, setApkProgress] = useState<number | null>(null);
  const pendingApkUpdate = useVaultStore((state) => state.pendingApkUpdate);
  const apkUpdateUrl = useVaultStore((state) => state.apkUpdateUrl);
  const setApkUpdateUrl = useVaultStore((state) => state.setApkUpdateUrl);
  const [urlModalVisible, setUrlModalVisible] = useState(false);
  const [diagBusy, setDiagBusy] = useState<'copy' | 'share' | 'save' | null>(null);
  const [diagMessage, setDiagMessage] = useState<string | null>(null);
  const [backgroundMessage, setBackgroundMessage] = useState<string | null>(null);

  useEffect(() => {
    void getUpdateStatus().then(setUpdateStatus);
    void getNativeVersionInfo().then(setApkVersion);
  }, []);

  useEffect(() => {
    if (!pendingApkUpdate) return;
    const id = setTimeout(() => {
      setApkManifest(pendingApkUpdate);
      setApkMessage(`Version ${pendingApkUpdate.versionName} (${pendingApkUpdate.versionCode}) is available.`);
      useVaultStore.setState({ pendingApkUpdate: null });
    }, 0);
    return () => clearTimeout(id);
  }, [pendingApkUpdate]);

  const onCheckUpdate = async () => {
    if (updateBusy) return;
    setUpdateBusy('check');
    setUpdateMessage(null);
    try {
      const result = await checkForAppUpdate();
      setUpdateAvailable(result.available);
      setUpdateMessage(result.message);
    } catch (error) { setUpdateMessage(String(error instanceof Error ? error.message : error)); }
    finally { setUpdateBusy(null); }
  };

  const onApplyUpdate = async () => {
    if (updateBusy) return;
    setUpdateBusy('download');
    setUpdateMessage('Downloading update…');
    try { await downloadAndApplyAppUpdate(); }
    catch (error) {
      setUpdateBusy(null);
      setUpdateMessage(String(error instanceof Error ? error.message : error));
    }
  };

  const onCheckApk = async () => {
    if (apkBusy) return;
    setApkBusy('check');
    setApkMessage(null);
    setApkManifest(null);
    try {
      const result = await checkForApkUpdate();
      setApkManifest(result.available ? result.manifest : null);
      setApkMessage(result.message);
    } catch (error) { setApkMessage(String(error instanceof Error ? error.message : error)); }
    finally { setApkBusy(null); }
  };

  const onInstallApk = async () => {
    if (!apkManifest || apkBusy) return;
    setApkBusy('download');
    setApkProgress(null);
    setApkMessage('Downloading APK…');
    try {
      await downloadAndInstallApk(apkManifest, setApkProgress);
      setApkMessage('Opening Android installer…');
    } catch (error) { setApkMessage(String(error instanceof Error ? error.message : error)); }
    finally { setApkBusy(null); }
  };

  const exportDiagText = async () => `PVVault diagnostics export\n\n${await exportDiagnostics()}`;
  const onCopyDiag = async () => {
    setDiagBusy('copy');
    try {
      const text = await exportDiagText();
      await Clipboard.setStringAsync(text);
      setDiagMessage(`Copied ${text.split('\n').length - 2} log lines to clipboard`);
    } catch (error) { setDiagMessage(String(error instanceof Error ? error.message : error)); }
    finally { setDiagBusy(null); }
  };
  const onSaveDiag = async () => {
    setDiagBusy('save');
    try {
      const uri = await saveDiagnosticsToExternalFile();
      setDiagMessage(`Saved log to ${uri}`);
    } catch (error) { setDiagMessage(String(error instanceof Error ? error.message : error)); }
    finally { setDiagBusy(null); }
  };
  const onShareDiag = async () => {
    setDiagBusy('share');
    try {
      const file = new File(Paths.cache, 'pvvault-diag.log');
      await file.write(await exportDiagText());
      await Sharing.shareAsync(file.uri, { mimeType: 'text/plain', dialogTitle: 'PVVault diagnostics log' });
    } catch (error) { setDiagMessage(String(error instanceof Error ? error.message : error)); }
    finally { setDiagBusy(null); }
  };

  const onBatteryExemption = async () => {
    const result = await openBatteryExemption();
    setBackgroundMessage(!result
      ? 'Available in Android builds with the background service.'
      : result.exempt
        ? 'PVVault is already exempt from battery optimization.'
        : 'Choose "Allow" / "Unrestricted" for PVVault in the system dialog.');
  };
  const onNotificationSettings = async () => {
    const opened = await openNotificationSettings();
    setBackgroundMessage(opened
      ? 'Allow notifications for PVVault so background progress stays visible.'
      : 'Available in Android builds with the background service.');
  };

  const versionName = apkVersion?.versionName ?? Constants.expoConfig?.version ?? '—';

  return (
    <>
      <SettingsDetailScreen title="System & about" subtitle="Updates, background work and diagnostics">
        <SettingsGroup title="App updates" icon="cloud-download-outline">
          <View style={styles.updateMeta}><Text style={styles.updateVersion}>PVVault v{versionName}</Text>{updateStatus?.runtimeVersion ? <Text style={styles.updateRuntime}>Runtime {updateStatus.runtimeVersion}</Text> : null}</View>
          <Text style={styles.sectionText}>{updateStatus?.enabled ? 'Download JavaScript and asset updates over the air. Native changes still require a new build.' : 'OTA updates are not configured for this build. Native changes require a new build.'}</Text>
          {updateMessage ? <Text style={styles.updateMessage}>{updateMessage}</Text> : null}
          <View style={styles.updateActions}>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: updateBusy !== null || !updateStatus?.enabled, busy: updateBusy === 'check' }} style={[styles.secondaryBtn, updateBusy !== null && styles.optionDisabled]} onPress={() => void onCheckUpdate()} disabled={updateBusy !== null || !updateStatus?.enabled}>
              {updateBusy === 'check' ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="refresh-outline" size={16} color={colors.accent} />}
              <Text style={styles.secondaryBtnText}>{updateBusy === 'check' ? 'Checking…' : 'Check for updates'}</Text>
            </Pressable>
            {updateAvailable ? (
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: updateBusy !== null, busy: updateBusy === 'download' }} style={[styles.primaryBtn, updateBusy !== null && styles.optionDisabled]} onPress={() => void onApplyUpdate()} disabled={updateBusy !== null}>
                {updateBusy === 'download' ? <ActivityIndicator size="small" color={colors.onAccent} /> : <Ionicons name="download-outline" size={16} color={colors.onAccent} />}
                <Text style={styles.primaryBtnText}>{updateBusy === 'download' ? 'Downloading…' : 'Download & restart'}</Text>
              </Pressable>
            ) : null}
          </View>
        </SettingsGroup>

        <SettingsGroup title="Standalone APK" icon="phone-portrait-outline">
          <View style={styles.updateMeta}><Text style={styles.updateVersion}>{apkVersion ? `v${apkVersion.versionName} (${apkVersion.versionCode})` : 'Current APK'}</Text>{apkManifest?.mandatory ? <Text style={styles.updateRequired}>Required</Text> : null}</View>
          <Text style={styles.sectionText}>{getApkManifestUrl() ? 'Download a signed standalone APK from your update server and install it through Android. The APK must use the same signing key.' : 'Set an update server URL below (or extra.updateManifestUrl in app.json) to enable standalone APK updates.'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit update server URL" style={styles.updateUrlRow} onPress={() => setUrlModalVisible(true)}>
            <Ionicons name="server-outline" size={15} color={colors.accent} />
            <Text style={styles.updateRuntime} numberOfLines={1}>{apkUpdateUrl || getApkManifestUrl() || 'Set update server URL…'}</Text>
            <Ionicons name="pencil" size={13} color={colors.textMuted} />
          </Pressable>
          {apkMessage ? <Text style={styles.updateMessage}>{apkMessage}</Text> : null}
          {apkProgress !== null && apkBusy === 'download' ? <Text style={styles.updateRuntime}>{Math.round(apkProgress * 100)}% downloaded</Text> : null}
          {apkManifest?.notes ? <Text style={styles.updateNotes}>{apkManifest.notes}</Text> : null}
          <View style={styles.updateActions}>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: apkBusy !== null || !getApkManifestUrl(), busy: apkBusy === 'check' }} style={[styles.secondaryBtn, apkBusy !== null && styles.optionDisabled]} onPress={() => void onCheckApk()} disabled={apkBusy !== null || !getApkManifestUrl()}>
              {apkBusy === 'check' ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="refresh-outline" size={16} color={colors.accent} />}
              <Text style={styles.secondaryBtnText}>{apkBusy === 'check' ? 'Checking…' : 'Check APK update'}</Text>
            </Pressable>
            {apkManifest ? (
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: apkBusy !== null, busy: apkBusy === 'download' }} style={[styles.primaryBtn, apkBusy !== null && styles.optionDisabled]} onPress={() => void onInstallApk()} disabled={apkBusy !== null}>
                {apkBusy === 'download' ? <ActivityIndicator size="small" color={colors.onAccent} /> : <Ionicons name="download-outline" size={16} color={colors.onAccent} />}
                <Text style={styles.primaryBtnText}>{apkBusy === 'download' ? 'Downloading…' : 'Download & install'}</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Allow installing unknown apps" style={styles.updateUrlRow} onPress={() => void openInstallPermissionSettings().catch((error) => setApkMessage(String(error)))}>
            <Ionicons name="shield-checkmark-outline" size={15} color={colors.textMuted} /><Text style={styles.updateRuntime}>Allow installing unknown apps…</Text>
          </Pressable>
        </SettingsGroup>

        <SettingsGroup title="Background work" icon="notifications-outline">
          <Text style={styles.sectionText}>Imports, indexing, story building and enhancing keep running behind a persistent notification. Exempt PVVault from battery optimization if long jobs stall screen-off, and allow notifications so progress stays visible.</Text>
          {backgroundMessage ? <Text style={styles.updateMessage}>{backgroundMessage}</Text> : null}
          <View style={styles.updateActions}>
            <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={() => void onBatteryExemption()}><Ionicons name="battery-charging-outline" size={16} color={colors.accent} /><Text style={styles.secondaryBtnText}>Battery exemption</Text></Pressable>
            <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={() => void onNotificationSettings()}><Ionicons name="notifications-outline" size={16} color={colors.accent} /><Text style={styles.secondaryBtnText}>Notifications</Text></Pressable>
          </View>
        </SettingsGroup>

        <SettingsGroup title="Diagnostics" icon="terminal-outline">
          <Text style={styles.sectionText}>A rolling activity log of screens, loads, imports, timers and errors — kept on this device only. Share it after a gray screen or crash so the cause can be traced.</Text>
          {diagMessage ? <Text style={styles.updateMessage}>{diagMessage}</Text> : null}
          <View style={styles.updateActions}>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: diagBusy !== null, busy: diagBusy === 'copy' }} style={[styles.secondaryBtn, diagBusy !== null && styles.optionDisabled]} onPress={() => void onCopyDiag()} disabled={diagBusy !== null}>
              {diagBusy === 'copy' ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="copy-outline" size={16} color={colors.accent} />}<Text style={styles.secondaryBtnText}>Copy log</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: diagBusy !== null, busy: diagBusy === 'share' }} style={[styles.secondaryBtn, diagBusy !== null && styles.optionDisabled]} onPress={() => void onShareDiag()} disabled={diagBusy !== null}>
              {diagBusy === 'share' ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="share-outline" size={16} color={colors.accent} />}<Text style={styles.secondaryBtnText}>Share log file</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Save log file on device" accessibilityState={{ disabled: diagBusy !== null, busy: diagBusy === 'save' }} style={[styles.secondaryBtn, diagBusy !== null && styles.optionDisabled]} onPress={() => void onSaveDiag()} disabled={diagBusy !== null}>
              {diagBusy === 'save' ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="save-outline" size={16} color={colors.accent} />}<Text style={styles.secondaryBtnText}>{diagBusy === 'save' ? 'Saving…' : 'Save log on device'}</Text>
            </Pressable>
          </View>
        </SettingsGroup>
        <Text style={styles.footer}>PVVault v{versionName} · on-device only</Text>
      </SettingsDetailScreen>

      {urlModalVisible ? (
        <TextInputModal
          title="Update server URL"
          description="HTTPS URL of update.json, or plain HTTP on your LAN/Tailscale. Saved in the encrypted vault DB."
          placeholder="https://host.ts.net/pvvault/update.json"
          submitLabel="Save"
          onClose={() => setUrlModalVisible(false)}
          onSubmit={(url) => { setApkUpdateUrl(url); setApkMessage('Update server saved. Tap "Check APK update" to use it.'); }}
        />
      ) : null}
    </>
  );
}
