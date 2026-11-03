import { create } from 'zustand';
import { getSetting, setSetting } from './db';
import type { SortDir, SortField, ViewMode } from './types';

/**
 * UI prefs live in the encrypted DB; this store mirrors them in memory.
 * `dataVersion` bumps whenever vault contents change, telling galleries to reload.
 */

interface VaultStoreState {
  viewMode: ViewMode;
  sortField: SortField;
  sortDir: SortDir;
  dataVersion: number;
  prefsLoaded: boolean;
  setViewMode: (v: ViewMode) => void;
  setSortField: (f: SortField) => void;
  setSortDir: (d: SortDir) => void;
  bump: () => void;
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  viewMode: 'grid',
  sortField: 'dateAdded',
  sortDir: 'desc',
  dataVersion: 0,
  prefsLoaded: false,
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
  const [viewMode, sortField, sortDir] = await Promise.all([
    getSetting('viewMode'),
    getSetting('sortField'),
    getSetting('sortDir'),
  ]);
  useVaultStore.setState({
    viewMode: viewMode === 'list' ? 'list' : 'grid',
    sortField: (['dateAdded', 'dateTaken', 'name', 'size'] as SortField[]).includes(sortField as SortField)
      ? (sortField as SortField)
      : 'dateAdded',
    sortDir: sortDir === 'asc' ? 'asc' : 'desc',
    prefsLoaded: true,
  });
}
