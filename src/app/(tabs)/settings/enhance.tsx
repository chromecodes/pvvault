import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { getEnhanceSettings, setEnhanceSetting, type EnhanceSettings } from '@/lib/upscale-queue';
import { colors } from '@/lib/theme';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { ChipRow, Divider, SettingField, SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function EnhanceSettingsScreen() {
  const [enhance, setEnhance] = useState<EnhanceSettings | null>(null);

  useEffect(() => { void getEnhanceSettings().then(setEnhance); }, []);

  const patchEnhance = (patch: Partial<EnhanceSettings>) => {
    setEnhance((current) => (current ? { ...current, ...patch } : current));
    for (const [key, value] of Object.entries(patch)) {
      void setEnhanceSetting(key as keyof EnhanceSettings, value as string | number | boolean);
    }
  };

  return (
    <SettingsDetailScreen title="Enhance" subtitle="On-device upscaling and processing schedule">
      <SettingsGroup title="Processing" icon="color-wand-outline">
        {!enhance ? <View style={styles.buildRow}><ActivityIndicator color={colors.accent} /><Text style={styles.buildText}>Loading enhance settings…</Text></View> : (
          <>
            <SettingField label="Run window" hint="Progresses while the app is open; the window decides when.">
              <ChipRow
                label="Run window"
                options={[{ value: 'anytime' as const, label: 'Anytime' }, { value: 'night' as const, label: 'Night' }]}
                value={enhance.windowMode}
                onChange={(value) => patchEnhance({ windowMode: value })}
                compare={(a, b) => a === b}
              />
            </SettingField>
            {enhance.windowMode === 'night' ? (
              <>
                <SettingField label="Window start">
                  <ChipRow label="Window start" options={[0, 120, 180, 300].map((minutes) => ({ value: minutes, label: timeLabel(minutes) }))} value={enhance.windowStart} onChange={(value) => patchEnhance({ windowStart: value })} />
                </SettingField>
                <SettingField label="Window end">
                  <ChipRow label="Window end" options={[240, 300, 360, 480].map((minutes) => ({ value: minutes, label: timeLabel(minutes) }))} value={enhance.windowEnd} onChange={(value) => patchEnhance({ windowEnd: value })} />
                </SettingField>
              </>
            ) : null}
            <Divider />
            <View style={styles.lockRow}>
              <View style={{ flex: 1 }}><Text style={styles.lockLabel}>Auto-queue small images after import</Text><Text style={styles.fieldHint}>Adds eligible images to the existing on-device queue.</Text></View>
              <Switch
                accessibilityLabel="Auto-queue small images after import"
                value={enhance.autoEnqueue}
                onValueChange={(value) => patchEnhance({ autoEnqueue: value })}
                trackColor={{ true: colors.accent, false: colors.line }}
                thumbColor={colors.onAccent}
              />
            </View>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title="Queue" icon="list-circle-outline">
        <Pressable accessibilityRole="button" style={styles.baRow} onPress={() => router.push('/enhance-queue')}>
          <Ionicons name="list-circle-outline" size={20} color={colors.accent} />
          <View style={styles.baBody}><Text style={styles.baTitle}>Enhance queue</Text><Text style={styles.baSub}>Per-job status, tile progress and cancellation</Text></View>
          <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
        </Pressable>
      </SettingsGroup>
    </SettingsDetailScreen>
  );
}

function timeLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
