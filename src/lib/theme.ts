import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { DarkTheme } from 'expo-router';
import { useVaultStore } from './store';

export interface ThemePalette {
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceAlt: string;
  line: string;
  lineSoft: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentBright: string;
  accentDim: string;
  /** Readable foreground for filled accent buttons. */
  onAccent: string;
  danger: string;
  dangerDim: string;
  ok: string;
  overlay: string;
}

const BASE_COLORS: ThemePalette = {
  bg: '#0B0E13',
  surface: '#151A22',
  surfaceElevated: '#1C222D',
  surfaceAlt: '#111620',
  line: '#252C38',
  lineSoft: '#1E2530',
  text: '#E7EAF0',
  textMuted: '#8A93A6',
  textFaint: '#5B6474',
  accent: '#8B7CFF',
  accentBright: '#A79BFF',
  accentDim: '#3A3457',
  onAccent: '#080B10',
  danger: '#F87171',
  dangerDim: '#4A2530',
  ok: '#4ADE80',
  overlay: 'rgba(0,0,0,0.65)',
};

export const THEME_PRESETS: { id: string; name: string; palette: ThemePalette }[] = [
  { id: 'violet', name: 'Violet', palette: BASE_COLORS },
  {
    id: 'slate',
    name: 'Slate grey',
    palette: {
      ...BASE_COLORS,
      bg: '#101216',
      surface: '#17191E',
      surfaceElevated: '#1D2026',
      surfaceAlt: '#13161B',
      line: '#2A2F38',
      lineSoft: '#222831',
      text: '#DCE1E8',
      textMuted: '#8A95A3',
      textFaint: '#56606D',
      accent: '#94A3B8',
      accentBright: '#C0CBD9',
      accentDim: '#39424F',
    },
  },
  {
    id: 'dim',
    name: 'Dim black',
    palette: {
      ...BASE_COLORS,
      bg: '#050607',
      surface: '#0C0E10',
      surfaceElevated: '#121518',
      surfaceAlt: '#080A0C',
      line: '#1C2025',
      lineSoft: '#15191D',
      text: '#D6D9DE',
      textMuted: '#7B8490',
      textFaint: '#4B535D',
      accent: '#7D8896',
      accentBright: '#AAB4C0',
      accentDim: '#29313A',
    },
  },
  {
    id: 'ocean',
    name: 'Ocean',
    palette: {
      ...BASE_COLORS,
      bg: '#081018',
      surface: '#101B26',
      surfaceElevated: '#162635',
      surfaceAlt: '#0D1720',
      line: '#203444',
      lineSoft: '#182A38',
      accent: '#45B7FF',
      accentBright: '#7DCDFF',
      accentDim: '#1D4562',
    },
  },
  {
    id: 'emerald',
    name: 'Emerald',
    palette: {
      ...BASE_COLORS,
      bg: '#0B120F',
      surface: '#131E18',
      surfaceElevated: '#1B2921',
      surfaceAlt: '#101A14',
      line: '#263B30',
      lineSoft: '#1D3025',
      accent: '#4ADE80',
      accentBright: '#82EAA6',
      accentDim: '#234B33',
    },
  },
  {
    id: 'sunset',
    name: 'Sunset',
    palette: {
      ...BASE_COLORS,
      bg: '#150E0A',
      surface: '#211710',
      surfaceElevated: '#2C1F15',
      surfaceAlt: '#1B130D',
      line: '#403025',
      lineSoft: '#32251B',
      accent: '#FFB454',
      accentBright: '#FFCE86',
      accentDim: '#594024',
    },
  },
  {
    id: 'rose',
    name: 'Rose',
    palette: {
      ...BASE_COLORS,
      bg: '#150C12',
      surface: '#21141D',
      surfaceElevated: '#2D1B27',
      surfaceAlt: '#1A1016',
      line: '#402635',
      lineSoft: '#321D29',
      accent: '#FB7AA8',
      accentBright: '#FFA5C4',
      accentDim: '#562C40',
    },
  },
];

export type Density = 'cozy' | 'compact';

export function getThemePalette(id: string): ThemePalette {
  return THEME_PRESETS.find((t) => t.id === id)?.palette ?? BASE_COLORS;
}

/** Live palette access for inline props (`colors.accent`, etc.). */
export const colors: ThemePalette = new Proxy(BASE_COLORS, {
  get(_target, property: keyof ThemePalette) {
    return getThemePalette(useVaultStore.getState().themeId)[property];
  },
});

export function useThemePalette(): ThemePalette {
  const id = useVaultStore((s) => s.themeId);
  return useMemo(() => getThemePalette(id), [id]);
}

const BASE_VALUES = new Map(Object.entries(BASE_COLORS).map(([key, value]) => [value, key]));

function mapValue(
  value: unknown,
  palette: ThemePalette,
  density: Density,
  key = '',
  baseValues = BASE_VALUES
): unknown {
  if (typeof value === 'string') {
    const token = baseValues.get(value);
    return token ? palette[token as keyof ThemePalette] : value;
  }
  if (typeof value === 'number' && density === 'compact') {
    if (/^(padding|margin|gap)/.test(key)) return Math.max(2, Math.round(value * 0.85));
  }
  if (Array.isArray(value)) return value.map((v) => mapValue(v, palette, density, key, baseValues));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = mapValue(v, palette, density, k, baseValues);
    return out;
  }
  return value;
}

/**
 * Makes a `StyleSheet.create` result reactive to theme + density changes without
 * rewriting every component's styles. Color tokens are replaced by their themed
 * equivalents; spacing/padding/gap is reduced slightly in compact mode.
 */
export function useThemedStyles<T extends Record<string, unknown>>(styles: T): T {
  const palette = useThemePalette();
  const density = useVaultStore((s) => s.density);
  return useMemo(() => mapValue(styles, palette, density) as T, [styles, palette, density]);
}

/**
 * Theme-aware drop-in replacement for `StyleSheet.create`. The returned styles
 * resolve against the current store on access, so existing StyleSheet styles
 * follow theme changes whenever their owner re-renders.
 */
export const createThemedStyles: typeof StyleSheet.create = (styles) => {
  const base = StyleSheet.create(styles);
  // Capture the palette this stylesheet was authored against, including modules
  // loaded after a theme change, so later palette changes remap correctly.
  const creationPalette = getThemePalette(useVaultStore.getState().themeId);
  const creationValues = new Map(
    Object.entries(creationPalette).map(([key, value]) => [value, key])
  );
  return new Proxy(base, {
    get(target, property: string) {
      const { themeId, density } = useVaultStore.getState();
      const palette = getThemePalette(themeId);
      return mapValue(target[property as keyof typeof target], palette, density, property, creationValues);
    },
  }) as typeof base;
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
};

/** Cross-platform card elevation (Android uses elevation, iOS the shadow* props). */
export const shadow = {
  card: {
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  sheet: {
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -8 },
    elevation: 16,
  },
};

export const VaultDarkTheme: typeof DarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.surface,
    text: colors.text,
    border: colors.line,
    notification: colors.accent,
  },
};
