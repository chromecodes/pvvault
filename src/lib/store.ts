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
  /** k-NN similarity: id of the source-point item, null = off */
  simSourceId: string | null;
  simSourceName: string | null;
  setSimSource: (id: string, name: string) => void;
  clearSimSource: () => void;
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
  const [viewMode, sortField, sortDir, simSourceId, simSourceName] = await Promise.all([
    getSetting('viewMode'),
    getSetting('sortField'),
    getSetting('sortDir'),
    getSetting('simSourceId'),
    getSetting('simSourceName'),
  ]);
  useVaultStore.setState({
    viewMode: viewMode === 'list' ? 'list' : 'grid',
    sortField: (['dateAdded', 'dateTaken', 'name', 'size'] as SortField[]).includes(sortField as SortField)
      ? (sortField as SortField)
      : 'dateAdded',
    sortDir: sortDir === 'asc' ? 'asc' : 'desc',
    simSourceId: simSourceId || null,
    simSourceName: simSourceName || null,
    prefsLoaded: true,
  });
}
