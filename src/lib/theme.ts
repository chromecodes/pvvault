import { DarkTheme } from 'expo-router';

export const colors = {
  bg: '#0B0E13',
  surface: '#151A22',
  surfaceElevated: '#1C222D',
  line: '#252C38',
  text: '#E7EAF0',
  textMuted: '#8A93A6',
  accent: '#8B7CFF',
  accentDim: '#3A3457',
  danger: '#F87171',
  dangerDim: '#4A2530',
  ok: '#4ADE80',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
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
