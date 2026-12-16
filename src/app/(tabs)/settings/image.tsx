import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { getImageSettings, setImageSetting } from '@/lib/media-settings';
import type { ImageSettings, ImageZoomCap } from '@/lib/media-core';
import { colors } from '@/lib/theme';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { ChipRow, Divider, SettingField, SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function ImageSettingsScreen() {
  const [image, setImage] = useState<ImageSettings | null>(null);

  useEffect(() => { void getImageSettings().then(setImage); }, []);

  const patch = (next: Partial<ImageSettings>) => {
    setImage((current) => (current ? { ...current, ...next } : current));
    for (const [key, value] of Object.entries(next)) {
      void setImageSetting(key as keyof ImageSettings, value as never);
    }
  };

  return (
    <SettingsDetailScreen title="Image" subtitle="Viewer fit, zoom and preloading">
      <SettingsGroup title="Viewer" icon="image-outline">
        {!image ? <Loading /> : (
          <>
            <SettingField label="Default fit" hint="How photos fill the viewer before zooming.">
              <ChipRow label="Default fit" options={[{ value: 'contain' as const, label: 'Contain' }, { value: 'cover' as const, label: 'Cover' }]} value={image.defaultFit} onChange={(value) => patch({ defaultFit: value })} compare={(a, b) => a === b} />
            </SettingField>
            <Divider />
            <SettingField label="Maximum pinch zoom">
              <ChipRow label="Maximum pinch zoom" options={([3, 4, 5] as ImageZoomCap[]).map((z) => ({ value: z, label: `${z}×` }))} value={image.maxPinchZoom} onChange={(value) => patch({ maxPinchZoom: value })} />
            </SettingField>
            <Divider />
            <SettingField label="Chrome auto-hide" hint="Applies to images only; videos use the Video setting.">
              <ChipRow label="Chrome auto-hide" options={[{ value: 0, label: 'Never' }, { value: 3, label: '3s' }, { value: 5, label: '5s' }]} value={image.chromeAutoHideSec} onChange={(value) => patch({ chromeAutoHideSec: value })} />
            </SettingField>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title="Performance" icon="speedometer-outline">
        {!image ? <Loading /> : (
          <>
            <SettingField label="Neighbour preload" hint="Images decoded ahead of the current page while paging.">
              <ChipRow label="Neighbour preload" options={[{ value: 0, label: 'Off' }, { value: 1, label: '±1' }, { value: 2, label: '±2' }]} value={image.neighbourPreload} onChange={(value) => patch({ neighbourPreload: value })} />
            </SettingField>
            <Divider />
            <SettingField label="Enhanced display preference" hint="Which version shows first when an enhanced copy exists.">
              <ChipRow label="Enhanced display preference" options={[{ value: 'highest' as const, label: 'Highest' }, { value: 'x2' as const, label: '×2' }, { value: 'x4' as const, label: '×4' }, { value: 'original' as const, label: 'Original' }]} value={image.enhancedDisplay} onChange={(value) => patch({ enhancedDisplay: value })} compare={(a, b) => a === b} />
            </SettingField>
          </>
        )}
      </SettingsGroup>
    </SettingsDetailScreen>
  );
}

function Loading() {
  return <View style={styles.buildRow}><ActivityIndicator color={colors.accent} /><Text style={styles.buildText}>Loading image settings…</Text></View>;
}
