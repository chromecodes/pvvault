import { create } from 'zustand';
import { getSetting, setSetting } from './db';
import type { GridStyle, SortDir, SortField, ViewMode } from './types';
import { buildStories, type Story } from './stories';
import type { ApkUpdateManifest } from './apk-updates';

export const STORY_THRESHOLDS: [number, string][] = [
  [0.65, 'Loose'],
  [0.72, 'Balanced'],
  [0.8, 'Tight'],
  [0.88, 'Very tight'],
];
// Reference (pin) filter: how similar a frame must be to a pinned frame to stay.
export const STORY_PIN_THRESHOLDS: [number, string][] = [
  [0.80, 'Loose'],
  [0.85, 'Balanced'],
  [0.90, 'Tight'],
  [0.95, 'Very tight'],
];
// fps = frames (images) per second: 120 fps => 120 images shown in 1 second
export const STORY_FPS: number[] = [1, 5, 15, 30, 45, 60, 75, 90, 120];
export type StoryFit = 'contain' | 'cover' | 'fill';

/**
 * UI prefs live in the encrypted DB; this store mirrors them in memory.
 * `dataVersion` bumps whenever vault contents change, telling galleries to reload.
 */

export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 6;

interface VaultStoreState {
  viewMode: ViewMode;
  sortField: SortField;
  sortDir: SortDir;
  dataVersion: number;
  prefsLoaded: boolean;
  /** k-NN similarity: id of the source-point item, null = off */
  simSourceId: string | null;
  simSourceName: string | null;
  /** gallery grid */
  gridStyle: GridStyle;
  columns: number;
  /** highlight-month filter ('YYYY-MM') or null */
  monthFilter: string | null;
  /** require biometric / device-credential unlock on launch + return to foreground */
  appLock: boolean;
  setAppLock: (v: boolean) => void;
  /** appearance: theme preset + layout density */
  themeId: string;
  density: 'cozy' | 'compact';
  /** increments when appearance changes (separate from vault dataVersion) */
  appearanceVersion: number;
  setThemeId: (id: string) => void;
  setDensity: (d: 'cozy' | 'compact') => void;
  setSimSource: (id: string, name: string) => void;
  clearSimSource: () => void;
  setViewMode: (v: ViewMode) => void;
  setSortField: (f: SortField) => void;
  setSortDir: (d: SortDir) => void;
  setGridStyle: (g: GridStyle) => void;
  setColumns: (n: number) => void;
  setMonthFilter: (m: string | null) => void;
  bump: () => void;
  /** stories */
  storyThreshold: number;
  storyPinSimilarity: number;
  storyFps: number;
  storyFit: StoryFit;
  /** Standalone APK update manifest URL; '' falls back to app.json extra.updateManifestUrl */
  apkUpdateUrl: string;
  setApkUpdateUrl: (url: string) => void;
  /** Manifest found by the launch-time check; consumed by the prompt sheet + Settings. */
  pendingApkUpdate: ApkUpdateManifest | null;
  setPendingApkUpdate: (m: ApkUpdateManifest | null) => void;
  /** Update prompt: latest versionCode the user chose "Not now" on (persisted). */
  dismissedApkVersionCode: number;
  setDismissedApkVersionCode: (code: number) => void;
  setStoryThreshold: (t: number) => void;
  setStoryPinSimilarity: (t: number) => void;
  setStoryFps: (f: number) => void;
  setStoryFit: (f: StoryFit) => void;
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  viewMode: 'grid',
  sortField: 'dateAdded',
  sortDir: 'desc',
  dataVersion: 0,
  prefsLoaded: false,
  simSourceId: null,
  simSourceName: null,
  setSimSource: (id, name) => {
    set({ simSourceId: id, simSourceName: name });
    void setSetting('simSourceId', id);
    void setSetting('simSourceName', name);
  },
  clearSimSource: () => {
    set({ simSourceId: null, simSourceName: null });
    void setSetting('simSourceId', '');
  },
  gridStyle: 'masonry',
  columns: 3,
  monthFilter: null,
  setGridStyle: (g) => {
    set({ gridStyle: g });
    void setSetting('gridStyle', g);
  },
  setColumns: (n) => {
    const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.round(n)));
    set({ columns: clamped });
    void setSetting('gridColumns', String(clamped));
  },
  setMonthFilter: (m) => {
    set({ monthFilter: m });
    void setSetting('monthFilter', m ?? '');
  },
  appLock: true,
  setAppLock: (v) => {
    set({ appLock: v });
    void setSetting('appLock', v ? '1' : '0');
  },
  themeId: 'violet',
  density: 'cozy',
  appearanceVersion: 0,
  setThemeId: (id) => {
    set((s) => ({ themeId: id, appearanceVersion: s.appearanceVersion + 1 }));
    void setSetting('themeId', id);
  },
  setDensity: (density) => {
    set((s) => ({ density, appearanceVersion: s.appearanceVersion + 1 }));
    void setSetting('density', density);
  },
  storyThreshold: 0.72,
  storyPinSimilarity: 0.9,
  storyFps: 30,
  storyFit: 'cover',
  apkUpdateUrl: '',
  setApkUpdateUrl: (url) => {
    set({ apkUpdateUrl: url.trim() });
    void setSetting('apkUpdateUrl', url.trim());
  },
  pendingApkUpdate: null,
  setPendingApkUpdate: (m) => set({ pendingApkUpdate: m }),
  dismissedApkVersionCode: 0,
  setDismissedApkVersionCode: (code) => {
    set({ dismissedApkVersionCode: code });
    void setSetting('dismissedApkVersionCode', String(code));
  },
  setStoryThreshold: (t) => {
    set({ storyThreshold: t });
    void setSetting('storyThreshold', String(t));
  },
  setStoryPinSimilarity: (t) => {
    set({ storyPinSimilarity: t });
    void setSetting('storyPinSimilarity', String(t));
  },
  setStoryFps: (f) => {
    set({ storyFps: f });
    void setSetting('storyFps', String(f));
  },
  setStoryFit: (f) => {
    set({ storyFit: f });
    void setSetting('storyFit', f);
  },
  setViewMode: (v) => {
    set({ viewMode: v });
    void setSetting('viewMode', v);
  },
  setSortField: (f) => {
    set({ sortField: f });
    void setSetting('sortField', f);
  },
  setSortDir: (d) => {
    set({ sortDir: d });
    void setSetting('sortDir', d);
  },
  bump: () => set({ dataVersion: get().dataVersion + 1 }),
}));

export async function loadPrefs(): Promise<void> {
  const [viewMode, sortField, sortDir, simSourceId, simSourceName, gridStyle, gridColumns, monthFilter, appLock, themeId, density, st, sps, sf, sfit, apkUpdateUrl, dismissedApkVersionCode] =
    await Promise.all([
      getSetting('viewMode'),
      getSetting('sortField'),
      getSetting('sortDir'),
      getSetting('simSourceId'),
      getSetting('simSourceName'),
      getSetting('gridStyle'),
      getSetting('gridColumns'),
      getSetting('monthFilter'),
      getSetting('appLock'),
      getSetting('themeId'),
      getSetting('density'),
      getSetting('storyThreshold'),
      getSetting('storyPinSimilarity'),
      getSetting('storyFps'),
      getSetting('storyFit'),
      getSetting('apkUpdateUrl'),
      getSetting('dismissedApkVersionCode'),
    ]);
  useVaultStore.setState({
    viewMode: viewMode === 'list' ? 'list' : 'grid',
    sortField: (['dateAdded', 'dateTaken', 'name', 'size'] as SortField[]).includes(sortField as SortField)
      ? (sortField as SortField)
      : 'dateAdded',
    sortDir: sortDir === 'asc' ? 'asc' : 'desc',
    simSourceId: simSourceId || null,
    simSourceName: simSourceName || null,
    gridStyle: (['masonry', 'square', 'portrait', 'landscape'] as GridStyle[]).includes(gridStyle as GridStyle)
      ? (gridStyle as GridStyle)
      : 'masonry',
    columns: Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, parseInt(gridColumns ?? '3', 10) || 3)),
    monthFilter: monthFilter || null,
    appLock: appLock == null ? true : appLock === '1',
    themeId: themeId || 'violet',
    density: density === 'compact' ? 'compact' : 'cozy',
    storyThreshold: st ? parseFloat(st) : 0.72,
    storyPinSimilarity: sps ? parseFloat(sps) : 0.9,
    storyFps: sf ? parseInt(sf, 10) : 30,
    storyFit: (['contain', 'cover', 'fill'] as StoryFit[]).includes(sfit as StoryFit)
      ? (sfit as StoryFit)
      : 'cover',
    apkUpdateUrl: apkUpdateUrl ?? '',
    dismissedApkVersionCode: parseInt(dismissedApkVersionCode ?? '0', 10) || 0,
    prefsLoaded: true,
  });
}


interface StoriesState {
  stories: Story[];
  building: boolean;
  /** Live build progress (pct 0..1 + phase label) while `building` is true. */
  buildProgress: { pct: number; label: string } | null;
  /** `${dataVersion}|${threshold}|${pinSimilarity}` of the last build */
  builtKey: string | null;
  rebuild: (
    threshold: number,
    pinSimilarity: number,
    dataVersion: number,
    force?: boolean
  ) => Promise<void>;
}

const storyBuildKey = (dataVersion: number, threshold: number, pinSimilarity: number) =>
  `${dataVersion}|${threshold}|${pinSimilarity}`;

export const useStoriesStore = create<StoriesState>((set) => {
  // Coalesce requests: while a build runs, remember only the latest settings and
  // run once more when it finishes. Identical requests are skipped entirely so
  // opening the Stories page reuses the cache unless settings or the vault changed.
  let queued: { threshold: number; pinSimilarity: number; dataVersion: number } | null = null;
  let running = false;
  return {
    stories: [],
    building: false,
    buildProgress: null,
    builtKey: null,
    rebuild: async (threshold, pinSimilarity, dataVersion, force = false) => {
      const key = storyBuildKey(dataVersion, threshold, pinSimilarity);
      if (!force && !running && useStoriesStore.getState().builtKey === key) return;

      queued = { threshold, pinSimilarity, dataVersion };
      if (running) return;
      running = true;
      set({ building: true, buildProgress: { pct: 0, label: 'Grouping images' } });
      try {
        while (queued) {
          const args = queued;
          queued = null;
          const stories = await buildStories(args.threshold, args.pinSimilarity, (p) =>
            set({ buildProgress: p })
          );
          set({
            stories,
            builtKey: storyBuildKey(args.dataVersion, args.threshold, args.pinSimilarity),
            buildProgress: null,
          });
        }
      } finally {
        running = false;
        set({ building: false, buildProgress: null });
      }
    },
  };
});
