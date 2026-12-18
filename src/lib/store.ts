import { create } from 'zustand';
import {
  clearStoryBuildCache,
  getImageEmbeddingIds,
  getImageEmbeddingsByIds,
  getStoryBuildCache,
  listItemsByIds,
  pruneStoryRows,
  saveStoryBuildCache,
  setSetting,
  getSetting,
} from './db';
import { createPrefWriteQueue } from './pref-write-queue';
import type { GridStyle, SortDir, SortField, ViewMode, VaultItem } from './types';
import {
  buildStoriesWithCache,
  storyKeyOf,
  storyUniverseDigest,
  type Story,
} from './stories';
import {
  EMBEDDING_MODEL_ID,
  STORY_ALGO_VERSION,
  classify,
  deltaRequiresFullBuild,
  parsePayload,
  pruneBuiltVideoKeys,
  reconcile,
  serializePayload,
  toCachedStory,
  type AddedFrame,
  type CachedStory,
  type StoryBuildPayload,
  type StoryCacheMeta,
} from './story-cache';
import type { ApkUpdateManifest } from './apk-updates';
import {
  parseCapturePref,
  serializeCapturePref,
} from './screen-capture-policy';

/** Pref setters are synchronous for the UI but serialized for SQLCipher. */
const prefWrites = createPrefWriteQueue(setSetting);

function queueSetting(key: string, value: string): void {
  prefWrites.queue(key, value);
}

/** Awaited when the app backgrounds so a kill cannot drop the latest prefs. */
export function flushPendingPrefs(): Promise<void> {
  return prefWrites.flush();
}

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
  /**
   * Screen-capture protection (1.2.7, device-local): when true,
   * `FLAG_SECURE` blocks screenshots, recordings and the recents preview.
   * The native flag must already match before this flips (fail closed).
   */
  preventScreenCapture: boolean;
  setPreventScreenCapture: (v: boolean) => void;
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
    queueSetting('simSourceId', id);
    queueSetting('simSourceName', name);
  },
  clearSimSource: () => {
    set({ simSourceId: null, simSourceName: null });
    queueSetting('simSourceId', '');
  },
  gridStyle: 'masonry',
  columns: 3,
  monthFilter: null,
  setGridStyle: (g) => {
    set({ gridStyle: g });
    queueSetting('gridStyle', g);
  },
  setColumns: (n) => {
    const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.round(n)));
    set({ columns: clamped });
    queueSetting('gridColumns', String(clamped));
  },
  setMonthFilter: (m) => {
    set({ monthFilter: m });
    queueSetting('monthFilter', m ?? '');
  },
  appLock: true,
  setAppLock: (v) => {
    set({ appLock: v });
    queueSetting('appLock', v ? '1' : '0');
  },
  preventScreenCapture: true,
  setPreventScreenCapture: (v) => {
    set({ preventScreenCapture: v });
    queueSetting('preventScreenCapture', serializeCapturePref(v));
  },
  themeId: 'violet',
  density: 'cozy',
  appearanceVersion: 0,
  setThemeId: (id) => {
    set((s) => ({ themeId: id, appearanceVersion: s.appearanceVersion + 1 }));
    queueSetting('themeId', id);
  },
  setDensity: (density) => {
    set((s) => ({ density, appearanceVersion: s.appearanceVersion + 1 }));
    queueSetting('density', density);
  },
  storyThreshold: 0.72,
  storyPinSimilarity: 0.9,
  storyFps: 30,
  storyFit: 'cover',
  apkUpdateUrl: '',
  setApkUpdateUrl: (url) => {
    set({ apkUpdateUrl: url.trim() });
    queueSetting('apkUpdateUrl', url.trim());
  },
  pendingApkUpdate: null,
  setPendingApkUpdate: (m) => set({ pendingApkUpdate: m }),
  dismissedApkVersionCode: 0,
  setDismissedApkVersionCode: (code) => {
    set({ dismissedApkVersionCode: code });
    queueSetting('dismissedApkVersionCode', String(code));
  },
  setStoryThreshold: (t) => {
    set({ storyThreshold: t });
    queueSetting('storyThreshold', String(t));
  },
  setStoryPinSimilarity: (t) => {
    set({ storyPinSimilarity: t });
    queueSetting('storyPinSimilarity', String(t));
  },
  setStoryFps: (f) => {
    set({ storyFps: f });
    queueSetting('storyFps', String(f));
  },
  setStoryFit: (f) => {
    set({ storyFit: f });
    queueSetting('storyFit', f);
  },
  setViewMode: (v) => {
    set({ viewMode: v });
    queueSetting('viewMode', v);
  },
  setSortField: (f) => {
    set({ sortField: f });
    queueSetting('sortField', f);
  },
  setSortDir: (d) => {
    set({ sortDir: d });
    queueSetting('sortDir', d);
  },
  bump: () => set({ dataVersion: get().dataVersion + 1 }),
}));

export async function loadPrefs(): Promise<void> {
  const [viewMode, sortField, sortDir, simSourceId, simSourceName, gridStyle, gridColumns, monthFilter, appLock, themeId, density, st, sps, sf, sfit, apkUpdateUrl, dismissedApkVersionCode, preventScreenCapture] =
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
      getSetting('preventScreenCapture'),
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
    preventScreenCapture: parseCapturePref(preventScreenCapture),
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
  /** story id → encoded video key, hydrated from the persisted build payload. */
  builtVideoKeys: Record<string, string>;
  /** True once the persisted build has been loaded (or proven absent). */
  hydrated: boolean;
  /** Loads the persisted build into memory (idempotent; safe to call at boot). */
  ensureLoaded: () => Promise<void>;
  rebuild: (
    threshold: number,
    pinSimilarity: number,
    dataVersion: number,
    force?: boolean
  ) => Promise<void>;
  /**
   * Write-through mutation: replaces the story list, recomputes the persisted
   * ids-only payload, and atomically saves any touched pins/orders.
   */
  commitStories: (
    stories: Story[],
    opts?: {
      vectors?: ReadonlyMap<string, Float32Array> | null;
      pins?: { key: string; ids: string[] }[];
      orders?: { key: string; ids: string[] }[];
      deleteKeys?: string[];
    }
  ) => Promise<void>;
  /** Records the key of the last encoded MP4 and persists it for the badge. */
  setBuiltVideoKey: (storyKey: string, videoKey: string) => Promise<void>;
  /** Drops the in-memory build after a restore/wipe (DB cache already cleared). */
  reset: () => void;
}

interface StoryBuildArgs {
  threshold: number;
  pinSimilarity: number;
  dataVersion: number;
  force: boolean;
}

function toVector(bytes: Uint8Array): Float32Array {
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function sameNumbers(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  const aa = a ?? [];
  const bb = b ?? [];
  return aa.length === bb.length && aa.every((n, i) => n === bb[i]);
}

function toStory(cached: CachedStory, itemById: ReadonlyMap<string, VaultItem>): Story | null {
  const items: VaultItem[] = [];
  const seen = new Set<string>();
  for (const id of cached.items) {
    const item = itemById.get(id);
    if (!item || seen.has(id)) continue;
    seen.add(id);
    items.push(item);
  }
  if (items.length < 2) return null;
  return {
    key: cached.id,
    title: cached.title,
    members: items,
    items,
    groupStarts: cached.groupStarts,
    pins: cached.pins.filter((p) => seen.has(p)),
  };
}

function buildMeta(
  threshold: number,
  pinSimilarity: number,
  universeDigest: string
): StoryCacheMeta {
  return {
    algo: STORY_ALGO_VERSION,
    model: EMBEDDING_MODEL_ID,
    threshold,
    pinSimilarity,
    universeDigest,
  };
}

export const useStoriesStore = create<StoriesState>((set) => {
  // Coalesce requests: while a build runs, remember only the latest settings and
  // run once more when it finishes.
  let queued: StoryBuildArgs | null = null;
  let running = false;
  /** In-memory mirror of the persisted ids-only build. */
  let payload: StoryBuildPayload | null = null;
  let cacheMeta: StoryCacheMeta | null = null;
  let loadPromise: Promise<void> | null = null;
  /** Bumped by reset() so an in-flight boot load cannot resurrect stale state. */
  let loadGeneration = 0;
  let digestMemo: { dataVersion: number; digest: string } | null = null;

  const currentPayload = (): StoryBuildPayload | null => payload;

  const ensureLoaded = async (): Promise<void> => {
    if (useStoriesStore.getState().hydrated) return;
    if (loadPromise) return loadPromise;
    const generation = loadGeneration;
    loadPromise = (async () => {
      try {
        const row = await getStoryBuildCache();
        if (generation !== loadGeneration) return;
        if (!row) {
          payload = null;
          cacheMeta = null;
          set({ hydrated: true });
          return;
        }
        const parsed = parsePayload(row.payloadJson);
        if (!parsed) {
          // Foreign/corrupt payload: a full rebuild is the only safe path.
          payload = null;
          cacheMeta = null;
          await clearStoryBuildCache();
          if (generation !== loadGeneration) return;
          set({ hydrated: true });
          return;
        }
        cacheMeta = row.meta;
        payload = parsed;

        const ids = new Set<string>();
        for (const s of parsed.stories) for (const id of s.items) ids.add(id);
        for (const id of parsed.pending) ids.add(id);
        const rows = await listItemsByIds([...ids]);
        if (generation !== loadGeneration) return;
        const itemById = new Map(rows.map((r) => [r.id, r]));
        const stories: Story[] = [];
        for (const cached of parsed.stories) {
          const story = toStory(cached, itemById);
          if (story) stories.push(story);
        }
        set({ stories, builtVideoKeys: parsed.builtVideoKeys, hydrated: true });
      } catch (e) {
        console.warn('story cache load failed', e);
        if (generation === loadGeneration) set({ hydrated: true });
      }
    })();
    try {
      await loadPromise;
    } finally {
      loadPromise = null;
    }
  };

  const savePayload = async (
    next: StoryBuildPayload,
    meta: StoryCacheMeta,
    extra: {
      pins?: { key: string; ids: string[] }[];
      orders?: { key: string; ids: string[] }[];
      deleteKeys?: string[];
    } = {}
  ): Promise<void> => {
    await saveStoryBuildCache({ meta, payloadJson: serializePayload(next), ...extra });
    payload = next;
    cacheMeta = meta;
  };

  const commitStories: StoriesState['commitStories'] = async (nextStories, opts = {}) => {
    await ensureLoaded();
    const previous = currentPayload();
    const prevById = new Map((previous?.stories ?? []).map((s) => [s.id, s]));
    const cached: CachedStory[] = nextStories.map((story) => {
      const prev = prevById.get(story.key);
      const unchanged =
        !!prev &&
        prev.title === story.title &&
        sameIds(prev.items, story.items.map((i) => i.id)) &&
        sameIds(prev.pins, story.pins) &&
        sameNumbers(prev.groupStarts, story.groupStarts);
      if (unchanged && prev) return prev;
      return toCachedStory(story, prev, opts.vectors ?? null);
    });

    const builtVideoKeys = pruneBuiltVideoKeys(
      previous?.builtVideoKeys ?? {},
      cached
    );
    const nextPayload: StoryBuildPayload = {
      v: 1,
      stories: cached,
      pending: previous?.pending ?? [],
      nextTitle: previous?.nextTitle ?? cached.length + 1,
      builtVideoKeys,
      known: previous?.known ?? [],
      builtAt: Date.now(),
    };

    // Persist before publishing: a kill right after a drag/pin gesture must not
    // leave the UI ahead of the DB (write-through, plan §4.11).
    if (cacheMeta) {
      await savePayload(nextPayload, cacheMeta, {
        pins: opts.pins,
        orders: opts.orders,
        deleteKeys: opts.deleteKeys,
      });
    } else {
      payload = nextPayload;
    }
    set({ stories: nextStories, builtVideoKeys });
  };
  const setBuiltVideoKey: StoriesState['setBuiltVideoKey'] = async (storyKey, videoKey) => {
    await ensureLoaded();
    const previous = currentPayload();
    const builtVideoKeys = { ...(previous?.builtVideoKeys ?? {}), [storyKey]: videoKey };
    set({ builtVideoKeys });
    if (!previous || !cacheMeta) return;
    const next: StoryBuildPayload = { ...previous, builtVideoKeys, builtAt: Date.now() };
    try {
      await savePayload(next, cacheMeta);
    } catch (e) {
      console.warn('story video key persist failed', e);
    }
  };

  const runIncremental = async (
    args: StoryBuildArgs,
    digest: string,
    universeArg: string[] | null
  ): Promise<boolean> => {
    const previous = currentPayload();
    if (!previous || !cacheMeta) return false;
    const universe = universeArg ?? (await getImageEmbeddingIds());
    const universeSet = new Set(universe);
    const cachedIds = new Set<string>();
    for (const s of previous.stories) for (const id of s.items) cachedIds.add(id);
    for (const id of previous.pending) cachedIds.add(id);

    const removed = [...cachedIds].filter((id) => !universeSet.has(id));
    const knownSet = new Set(previous.known);
    const addedIds = universe.filter((id) => !knownSet.has(id));
    // Legacy heal (1.4.5): ids earlier payloads marked known but left out
    // of both stories and pending (the old 200-cap drops). They are still
    // embedded and in the universe — feed them back as heal candidates so
    // one incremental pass re-admits them to pending (uncapped now).
    const droppedIds = previous.known.filter((id) => universeSet.has(id) && !cachedIds.has(id));

    if (deltaRequiresFullBuild(addedIds.length, cachedIds.size)) return false;

    if (addedIds.length === 0 && removed.length === 0 && droppedIds.length === 0) {
      // Only images the build never clustered changed (e.g. beyond the memory
      // cap): refresh the known set + digest, keep stories untouched.
      const meta = buildMeta(args.threshold, args.pinSimilarity, digest);
      const next: StoryBuildPayload = {
        ...previous,
        known: universe,
        builtAt: Date.now(),
      };
      await savePayload(next, meta);
      return true;
    }

    const needVecIds = new Set<string>();
    for (const s of previous.stories) {
      for (const id of s.reps) needVecIds.add(id);
      for (const id of s.pins) needVecIds.add(id);
    }
    for (const id of previous.pending) needVecIds.add(id);
    for (const id of droppedIds) needVecIds.add(id);
    for (const id of addedIds) needVecIds.add(id);
    const vectors = new Map<string, Float32Array>();
    for (const row of await getImageEmbeddingsByIds([...needVecIds])) {
      if (row.embedding) vectors.set(row.id, toVector(row.embedding));
    }

    const metaIds = new Set<string>(cachedIds);
    for (const id of droppedIds) metaIds.add(id);
    for (const id of addedIds) metaIds.add(id);
    const itemRows = await listItemsByIds([...metaIds].filter((id) => universeSet.has(id)));
    const itemById = new Map(itemRows.map((row) => [row.id, row]));

    const added: AddedFrame[] = [];
    for (const id of addedIds) {
      const item = itemById.get(id);
      const vec = vectors.get(id);
      if (item && vec) added.push({ item, vec });
    }

    const result = await reconcile(previous.stories, removed, added, {
      threshold: args.threshold,
      pinSimilarity: args.pinSimilarity,
      nextTitle: previous.nextTitle,
      pending: [...previous.pending, ...droppedIds],
      healIds: droppedIds,
      itemById,
      vectors,
      idFor: storyKeyOf,
    });

    const stories: Story[] = [];
    for (const cached of result.stories) {
      const story = toStory(cached, itemById);
      if (story) stories.push(story);
    }
    const builtVideoKeys = pruneBuiltVideoKeys(previous.builtVideoKeys, result.stories);
    const meta = buildMeta(args.threshold, args.pinSimilarity, digest);
    const next: StoryBuildPayload = {
      v: 1,
      stories: result.stories,
      pending: result.pending,
      nextTitle: result.nextTitle,
      builtVideoKeys,
      known: universe,
      builtAt: Date.now(),
    };
    await savePayload(next, meta, { deleteKeys: result.removedStoryKeys });
    set({ stories, builtVideoKeys });
    return true;
  };

  const runFull = async (args: StoryBuildArgs, digest: string, universeArg: string[] | null) => {
    const universe = universeArg ?? (await getImageEmbeddingIds());
    const finalDigest = digest || storyUniverseDigest(universe);
    set({ building: true, buildProgress: { pct: 0, label: 'Grouping images' } });
    const result = await buildStoriesWithCache(args.threshold, args.pinSimilarity, (p) =>
      set({ buildProgress: p })
    );
    const builtVideoKeys = pruneBuiltVideoKeys(
      currentPayload()?.builtVideoKeys ?? {},
      result.cached
    );
    const meta = buildMeta(args.threshold, args.pinSimilarity, finalDigest);
    const next: StoryBuildPayload = {
      v: 1,
      stories: result.cached,
      pending: result.pending,
      nextTitle: result.cached.length + 1,
      builtVideoKeys,
      known: universe,
      builtAt: Date.now(),
    };
    await savePayload(next, meta);
    // Only after the new ids are durable may rows for re-keyed stories go.
    try {
      await pruneStoryRows(result.cached.map((s) => s.id));
    } catch (e) {
      console.warn('story row prune failed', e);
    }
    digestMemo = { dataVersion: args.dataVersion, digest: finalDigest };
    set({ stories: result.stories, builtVideoKeys, buildProgress: null });
  };

  const runBuild = async (args: StoryBuildArgs): Promise<void> => {
    await ensureLoaded();

    let universe: string[] | null = null;
    let digest: string;
    if (!args.force && digestMemo && digestMemo.dataVersion === args.dataVersion) {
      digest = digestMemo.digest;
    } else {
      universe = await getImageEmbeddingIds();
      digest = storyUniverseDigest(universe);
      digestMemo = { dataVersion: args.dataVersion, digest };
    }

    const decision =
      args.force || !payload || !cacheMeta
        ? 'full'
        : classify(cacheMeta, {
            threshold: args.threshold,
            pinSimilarity: args.pinSimilarity,
          }, digest);

    if (decision === 'hit') return;

    // Recompute against the set we are about to persist so the stored digest
    // always describes the stored `known` ids (the memo only gates the check).
    universe = universe ?? (await getImageEmbeddingIds());
    digest = storyUniverseDigest(universe);

    if (decision === 'incremental') {
      try {
        if (await runIncremental(args, digest, universe)) return;
      } catch (e) {
        console.warn('incremental story sync failed; rebuilding', e);
      }
    }

    await runFull(args, digest, universe);
  };

  return {
    stories: [],
    building: false,
    buildProgress: null,
    builtVideoKeys: {},
    hydrated: false,
    ensureLoaded,
    commitStories,
    setBuiltVideoKey,
    reset: () => {
      loadGeneration++;
      payload = null;
      cacheMeta = null;
      digestMemo = null;
      set({
        stories: [],
        builtVideoKeys: {},
        hydrated: true,
        building: false,
        buildProgress: null,
      });
    },
    rebuild: async (threshold, pinSimilarity, dataVersion, force = false) => {
      queued = { threshold, pinSimilarity, dataVersion, force: force || !!queued?.force };
      if (running) return;
      running = true;
      try {
        while (queued) {
          const args = queued;
          queued = null;
          await runBuild(args);
        }
      } finally {
        running = false;
        set({ building: false, buildProgress: null });
      }
    },
  };
});
