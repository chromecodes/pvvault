import { create } from 'zustand';
import { getSetting, setSetting } from './db';
import type { GridStyle, SortDir, SortField, ViewMode } from './types';
import { buildStories, type Story } from './stories';

export const STORY_THRESHOLDS: [number, string][] = [
  [0.65, 'Loose'],
  [0.72, 'Balanced'],
  [0.8, 'Tight'],
  [0.88, 'Very tight'],
];
export const STORY_PACES: number[] = [0.5, 1, 2, 3, 5];
export const STORY_FPS: number[] = [1, 15, 30, 45, 60, 75, 90, 120];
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
  storyPace: number;
  storyFps: number;
  storyFit: StoryFit;
  setStoryThreshold: (t: number) => void;
  setStoryPace: (p: number) => void;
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
  storyThreshold: 0.72,
  storyPace: 2,
  storyFps: 30,
  storyFit: 'cover',
  setStoryThreshold: (t) => {
    set({ storyThreshold: t });
    void setSetting('storyThreshold', String(t));
  },
  setStoryPace: (p) => {
    set({ storyPace: p });
    void setSetting('storyPace', String(p));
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
  const [viewMode, sortField, sortDir, simSourceId, simSourceName, gridStyle, gridColumns, monthFilter, st, sp, sf, sfit] =
    await Promise.all([
      getSetting('viewMode'),
      getSetting('sortField'),
      getSetting('sortDir'),
      getSetting('simSourceId'),
      getSetting('simSourceName'),
      getSetting('gridStyle'),
      getSetting('gridColumns'),
      getSetting('monthFilter'),
      getSetting('storyThreshold'),
      getSetting('storyPace'),
      getSetting('storyFps'),
      getSetting('storyFit'),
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
    storyThreshold: st ? parseFloat(st) : 0.72,
    storyPace: sp ? parseFloat(sp) : 2,
    storyFps: sf ? parseInt(sf, 10) : 30,
    storyFit: (['contain', 'cover', 'fill'] as StoryFit[]).includes(sfit as StoryFit)
      ? (sfit as StoryFit)
      : 'cover',
    prefsLoaded: true,
  });
}


interface StoriesState {
  stories: Story[];
  building: boolean;
  rebuild: (threshold: number) => Promise<void>;
}

export const useStoriesStore = create<StoriesState>((set) => ({
  stories: [],
  building: false,
  rebuild: async (threshold: number) => {
    if (useStoriesStore.getState().building) return;
    set({ building: true });
    try {
      const stories = await buildStories(threshold);
      set({ stories });
    } finally {
      set({ building: false });
    }
  },
}));
