import { useEffect, useState } from 'react';
import { ActivityIndicator, Switch, Text, View } from 'react-native';
import { getVideoSettings, setVideoSetting } from '@/lib/media-settings';
import type { ForwardBufferSec, SeekStepSec, VideoSettings, VideoSpeed } from '@/lib/media-core';
import { colors } from '@/lib/theme';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { ChipRow, Divider, SettingField, SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function VideoSettingsScreen() {
  const [video, setVideo] = useState<VideoSettings | null>(null);

  useEffect(() => { void getVideoSettings().then(setVideo); }, []);

  const patch = (next: Partial<VideoSettings>) => {
    setVideo((current) => (current ? { ...current, ...next } : current));
    for (const [key, value] of Object.entries(next)) {
      void setVideoSetting(key as keyof VideoSettings, value as never);
    }
  };

  return (
    <SettingsDetailScreen title="Video" subtitle="Playback, buffering, aspect & per-video adjustments">
      <SettingsGroup title="Playback" icon="play-circle-outline">
        {!video ? <Loading /> : (
          <>
            <SettingField label="Default speed" hint="New videos start at this speed unless a per-video speed is saved.">
              <ChipRow label="Default speed" options={([0.5, 1, 1.5, 2] as VideoSpeed[]).map((s) => ({ value: s, label: `${s}×` }))} value={video.defaultSpeed} onChange={(value) => patch({ defaultSpeed: value })} />
            </SettingField>
            <Divider />
            <SwitchRow label="Autoplay on open" hint="Start playing as soon as a video opens." value={video.autoplay} onChange={(v) => patch({ autoplay: v })} />
            <Divider />
            <SwitchRow label="Loop playback" hint="Replay from the start when a video ends." value={video.loop} onChange={(v) => patch({ loop: v })} />
            <Divider />
            <SwitchRow label="Resume last position" hint="Reopen a video where you left off." value={video.resume} onChange={(v) => patch({ resume: v })} />
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title="Controls & gestures" icon="hand-left-outline">
        {!video ? <Loading /> : (
          <>
            <SettingField label="Controls auto-hide" hint="How long player chrome stays before it fades during playback.">
              <ChipRow label="Controls auto-hide" options={[{ value: 2, label: '2s' }, { value: 3, label: '3s' }, { value: 5, label: '5s' }, { value: 0, label: 'Never' }]} value={video.controlsAutoHideSec} onChange={(value) => patch({ controlsAutoHideSec: value })} />
            </SettingField>
            <Divider />
            <SettingField label="Double-tap seek step">
              <ChipRow label="Double-tap seek step" options={([5, 10, 15] as SeekStepSec[]).map((s) => ({ value: s, label: `${s}s` }))} value={video.seekStepSec} onChange={(value) => patch({ seekStepSec: value })} />
            </SettingField>
            <Divider />
            <SettingField label="Swipe-seek sensitivity" hint="Distance a full-width swipe travels through the video.">
              <ChipRow label="Swipe-seek sensitivity" options={[{ value: 'low' as const, label: 'Low' }, { value: 'standard' as const, label: 'Standard' }, { value: 'high' as const, label: 'High' }]} value={video.swipeSensitivity} onChange={(value) => patch({ swipeSensitivity: value })} compare={(a, b) => a === b} />
            </SettingField>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title="Decoding & aspect" icon="scan-outline">
        {!video ? <Loading /> : (
          <>
            <SettingField label="Forward buffer" hint="Seconds of video buffered ahead. Higher is smoother on slow storage, costs memory.">
              <ChipRow label="Forward buffer" options={([10, 20, 40] as ForwardBufferSec[]).map((s) => ({ value: s, label: `${s}s` }))} value={video.forwardBufferSec} onChange={(value) => patch({ forwardBufferSec: value })} />
            </SettingField>
            <Divider />
            <SettingField label="Default aspect" hint="How video fills the player before any per-video override.">
              <ChipRow label="Default aspect" options={[{ value: 'contain' as const, label: 'Original' }, { value: 'cover' as const, label: 'Fill' }, { value: 'fill' as const, label: 'Stretch' }]} value={video.defaultFit} onChange={(value) => patch({ defaultFit: value })} compare={(a, b) => a === b} />
            </SettingField>
            <Divider />
            <SettingField label="Default fixed ratio" hint="Letterboxes video to a fixed frame shape.">
              <ChipRow label="Default fixed ratio" options={(['original', '1:1', '4:3', '16:9', '21:9'] as const).map((r) => ({ value: r, label: r === 'original' ? 'Original' : r }))} value={video.defaultFixedRatio} onChange={(value) => patch({ defaultFixedRatio: value })} compare={(a, b) => a === b} />
            </SettingField>
            <Divider />
            <SwitchRow label="Background audio" hint="Deferred — playback pauses when the app leaves the foreground (privacy model)." value={false} onChange={() => undefined} />
          </>
        )}
      </SettingsGroup>
    </SettingsDetailScreen>
  );
}

function Loading() {
  return <View style={styles.buildRow}><ActivityIndicator color={colors.accent} /><Text style={styles.buildText}>Loading video settings…</Text></View>;
}

function SwitchRow({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.lockRow}>
      <View style={{ flex: 1 }}><Text style={styles.lockLabel}>{label}</Text><Text style={styles.fieldHint}>{hint}</Text></View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: colors.accent, false: colors.line }} thumbColor={colors.onAccent} />
    </View>
  );
}
