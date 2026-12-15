import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MAX_COLUMNS, MIN_COLUMNS, useVaultStore } from '@/lib/store';
import { colors, THEME_PRESETS, type Density } from '@/lib/theme';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { ChipRow, Divider, SettingField, SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { settingsStyles as styles } from '@/components/settings/settingsStyles';

export default function AppearanceSettings() {
  const themeId = useVaultStore((state) => state.themeId);
  const setThemeId = useVaultStore((state) => state.setThemeId);
  const density = useVaultStore((state) => state.density);
  const setDensity = useVaultStore((state) => state.setDensity);
  const columns = useVaultStore((state) => state.columns);
  const setColumns = useVaultStore((state) => state.setColumns);
  const gridStyle = useVaultStore((state) => state.gridStyle);
  const setGridStyle = useVaultStore((state) => state.setGridStyle);

  return (
    <SettingsDetailScreen title="Appearance" subtitle="Theme, density & gallery layout">
      <SettingsGroup title="Theme" icon="color-palette-outline">
        <SettingField label="Color palette" hint="Changes apply instantly across the app.">
          <View style={styles.themeGrid}>
            {THEME_PRESETS.map((preset) => {
              const active = preset.id === themeId;
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${preset.name} theme`}
                  accessibilityState={{ selected: active }}
                  style={[styles.themeCard, active && styles.themeCardActive]}
                  onPress={() => setThemeId(preset.id)}
                >
                  <View style={[styles.themePreview, { backgroundColor: preset.palette.bg, borderColor: active ? preset.palette.accent : preset.palette.line }]}>
                    <View style={[styles.themeSwatch, { backgroundColor: preset.palette.accent }]} />
                    <View style={[styles.themeSwatchAlt, { backgroundColor: preset.palette.surfaceElevated }]} />
                    {active ? <View style={[styles.themeCheck, { backgroundColor: preset.palette.accent }]}><Ionicons name="checkmark" size={12} color={preset.palette.onAccent} /></View> : null}
                  </View>
                  <Text style={[styles.themeName, active && styles.themeNameActive]}>{preset.name}</Text>
                </Pressable>
              );
            })}
          </View>
        </SettingField>
      </SettingsGroup>

      <SettingsGroup title="Gallery layout" icon="grid-outline">
        <SettingField label="Layout density" hint="Compact tightens spacing across the app.">
          <ChipRow
            label="Layout density"
            options={([['cozy', 'Cozy'], ['compact', 'Compact']] as [Density, string][]).map(([value, label]) => ({ value, label }))}
            value={density}
            onChange={setDensity}
            compare={(a, b) => a === b}
          />
        </SettingField>
        <Divider />
        <View style={styles.gridSettingRow}>
          <View style={{ flex: 1 }}><Text style={styles.fieldLabel}>Grid columns</Text><Text style={styles.fieldHint}>Default number of columns in the gallery.</Text></View>
          <View style={styles.stepper}>
            <Pressable accessibilityRole="button" accessibilityLabel="Decrease grid columns" hitSlop={8} style={styles.stepperBtn} onPress={() => setColumns(columns - 1)} disabled={columns <= MIN_COLUMNS}>
              <Ionicons name="remove" size={17} color={columns <= MIN_COLUMNS ? colors.textFaint : colors.text} />
            </Pressable>
            <Text style={styles.stepperValue} accessibilityLiveRegion="polite">{columns}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Increase grid columns" hitSlop={8} style={styles.stepperBtn} onPress={() => setColumns(columns + 1)} disabled={columns >= MAX_COLUMNS}>
              <Ionicons name="add" size={17} color={columns >= MAX_COLUMNS ? colors.textFaint : colors.text} />
            </Pressable>
          </View>
        </View>
        <SettingField label="Grid shape" hint="Free keeps original aspect ratios.">
          <ChipRow
            label="Grid shape"
            options={([['masonry', 'Free'], ['square', 'Square'], ['portrait', 'Portrait'], ['landscape', 'Landscape']] as const).map(([value, label]) => ({ value, label }))}
            value={gridStyle}
            onChange={setGridStyle}
            compare={(a, b) => a === b}
          />
        </SettingField>
      </SettingsGroup>
    </SettingsDetailScreen>
  );
}
