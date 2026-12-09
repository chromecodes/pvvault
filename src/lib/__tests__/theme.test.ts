import { describe, expect, it, vi } from 'vitest';
import { colors, createThemedStyles, getThemePalette, THEME_PRESETS } from '../theme';
import { useVaultStore } from '../store';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('expo-router', () => ({ DarkTheme: { colors: {} } }));
vi.mock('../store', () => {
  const state = { themeId: 'violet', density: 'cozy' };
  const useVaultStore = (selector: (s: typeof state) => unknown) => selector(state);
  useVaultStore.getState = () => state;
  return { useVaultStore };
});

describe('theme presets', () => {
  it('has distinct accents for each preset', () => {
    expect(new Set(THEME_PRESETS.map((t) => t.palette.accent)).size).toBe(THEME_PRESETS.length);
  });

  it('returns the selected palette', () => {
    expect(getThemePalette('ocean').accent).toBe('#45B7FF');
    expect(getThemePalette('emerald').accent).toBe('#4ADE80');
  });

  it('includes subdued slate and dim-black palettes', () => {
    expect(getThemePalette('slate').bg).toBe('#101216');
    expect(getThemePalette('dim').bg).toBe('#050607');
    expect(getThemePalette('slate').accent).not.toBe(getThemePalette('dim').accent);
  });

  it('falls back to the default palette for an unknown id', () => {
    expect(getThemePalette('does-not-exist').accent).toBe(getThemePalette('violet').accent);
  });
});

describe('themed styles', () => {
  it('maps inline colors to the active palette', () => {
    useVaultStore.getState().themeId = 'ocean';
    expect(colors.accent).toBe('#45B7FF');
  });

  it('remaps authored styles and applies compact spacing', () => {
    useVaultStore.getState().themeId = 'violet';
    useVaultStore.getState().density = 'cozy';
    const styles = createThemedStyles({
      card: { backgroundColor: '#0B0E13', borderColor: '#8B7CFF', padding: 16 },
    });
    useVaultStore.getState().themeId = 'ocean';
    useVaultStore.getState().density = 'compact';
    expect(styles.card.backgroundColor).toBe('#081018');
    expect(styles.card.borderColor).toBe('#45B7FF');
    expect(styles.card.padding).toBe(14);
    useVaultStore.getState().themeId = 'violet';
    useVaultStore.getState().density = 'cozy';
  });
});
