import type { Ionicons } from '@expo/vector-icons';

export const LEGACY_SETTINGS_AREAS = [
  'appearance',
  'similar-index',
  'search-index',
  'stories',
  'enhance',
  'security',
  'backup',
  'app-updates',
  'standalone-apk',
  'background-work',
  'diagnostics',
  'danger-zone',
] as const;

export type LegacySettingsArea = (typeof LEGACY_SETTINGS_AREAS)[number];

export interface SettingsDestination {
  id: 'appearance' | 'library' | 'enhance' | 'video' | 'image' | 'privacy' | 'storage' | 'system';
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: `/settings/${string}`;
  group: 'Personalize' | 'Library' | 'Protection' | 'App';
  areas: readonly LegacySettingsArea[];
}

/** Single source of truth for the Settings hub and the 1.3 migration inventory. */
export const SETTINGS_DESTINATIONS: readonly SettingsDestination[] = [
  {
    id: 'appearance', title: 'Appearance', subtitle: 'Theme, density & gallery layout', icon: 'color-palette-outline',
    route: '/settings/appearance', group: 'Personalize', areas: ['appearance'],
  },
  {
    id: 'library', title: 'Library & stories', subtitle: 'Indexes and story playback', icon: 'library-outline',
    route: '/settings/library', group: 'Library', areas: ['similar-index', 'search-index', 'stories'],
  },
  {
    id: 'enhance', title: 'Enhance', subtitle: 'Queue and processing schedule', icon: 'color-wand-outline',
    route: '/settings/enhance', group: 'Library', areas: ['enhance'],
  },
  {
    id: 'video', title: 'Video', subtitle: 'Playback, buffering, aspect & adjustments', icon: 'videocam-outline',
    route: '/settings/video', group: 'App', areas: [],
  },
  {
    id: 'image', title: 'Image', subtitle: 'Viewer fit, zoom and preloading', icon: 'image-outline',
    route: '/settings/image', group: 'Library', areas: [],
  },
  {
    id: 'privacy', title: 'Privacy & backup', subtitle: 'App lock, capture privacy and vault data', icon: 'shield-checkmark-outline',
    route: '/settings/privacy', group: 'Protection', areas: ['security', 'backup', 'danger-zone'],
  },
  {
    id: 'storage', title: 'Storage', subtitle: 'Space, caches & cache limit', icon: 'server-outline',
    route: '/settings/storage', group: 'App', areas: [],
  },
  {
    id: 'system', title: 'System & about', subtitle: 'Updates, background work & diagnostics', icon: 'settings-outline',
    route: '/settings/system', group: 'App', areas: ['app-updates', 'standalone-apk', 'background-work', 'diagnostics'],
  },
] as const;
