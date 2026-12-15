/* eslint-disable react-hooks/refs -- drag-select wrapper props are consumed
 * during render (ref + responder handlers). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { ScrollView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { GridSkeleton } from './Skeleton';
import { useGridDragSelect } from '@/hooks/useDragSelection';
import { useDuplicateSummary } from '@/hooks/useDuplicates';
import { ScreenHeader, HeaderIconButton } from './ScreenHeader';
import { FastScroller, type FastScrollerHandle } from './FastScroller';
import { MotionItem, useSheetMotion } from './motion';
import Animated from 'react-native-reanimated';
import { ViewerModal } from './ViewerModal';
import { FolderPickerModal } from './FolderPickerModal';
import { ImportProgressOverlay } from './ImportProgressOverlay';
import { useVaultItems } from '@/hooks/useVaultItems';
import { useVaultStore, MAX_COLUMNS, MIN_COLUMNS } from '@/lib/store';
import { importAssets, deleteItemFiles, type ImportProgress } from '@/lib/vault';
import { deleteItemRows, hasEmbedding, moveItemsToFolder } from '@/lib/db';
import { enqueueItems } from '@/lib/upscale-queue';
import { computeAndStoreEmbedding, rankBySimilarityTo, type SimilarityResult } from '@/lib/embeddings';
import { formatBytes, formatDate, formatDuration } from '@/lib/format';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';
import type { GridStyle, MediaType, SortField, VaultItem, ViewMode } from '@/lib/types';

const SORT_OPTIONS: [SortField, string][] = [
  ['dateAdded', 'Date added'],
  ['dateTaken', 'Date taken'],
  ['name', 'Name'],
  ['size', 'Size'],
];

const GRID_STYLES: [GridStyle, string][] = [
  ['masonry', 'Free'],
  ['square', 'Square'],
  ['portrait', 'Portrait'],
  ['landscape', 'Landscape'],
];

/** width/height of fixed-shape cells */
const STYLE_ASPECT: Record<Exclude<GridStyle, 'masonry'>, number> = {
  square: 1,
  portrait: 3 / 4,
  landscape: 4 / 3,
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthKeyOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabelOf(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1] ?? '?'} ${y}`;
}

function ratioOf(item: VaultItem): number {
  if (item.width && item.height) return item.width / item.height;
  return item.type === 'video' ? 16 / 9 : 1;
}

function clampRatio(r: number): number {
  return Math.max(0.45, Math.min(2.4, r));
}

interface CellBox {
  top: number;
  index: number;
  height: number;
}
export interface GridLayout {
  cols: CellBox[][];
  colWidth: number;
}

/** Fixed-shape grid: row-major columns of equal cells. */
function gridColumns(count: number, columns: number, cellW: number, cellH: number): GridLayout {
  const cols: CellBox[][] = Array.from({ length: columns }, () => []);
  for (let i = 0; i < count; i++) {
    cols[i % columns].push({ top: Math.floor(i / columns) * cellH, index: i, height: cellH });
  }
  return { cols, colWidth: cellW };
}

/** Masonry: greedily pack each item into the shortest column (checksum of
 *  FlashList's default, non-optimized arrangement). Heights mirror the cell. */
function masonryColumns(items: VaultItem[], columns: number, contentW: number): GridLayout {
  const colWidth = contentW / columns;
  const tileW = Math.max(40, colWidth - 4);
  const heights = new Array(columns).fill(0);
  const cols: CellBox[][] = Array.from({ length: columns }, () => []);
  items.forEach((item, index) => {
    const h = Math.round(tileW / clampRatio(ratioOf(item))) + 4;
    let c = 0;
    for (let i = 1; i < columns; i++) if (heights[i] < heights[c]) c = i;
    cols[c].push({ top: heights[c], index, height: h });
    heights[c] += h;
  });
  return { cols, colWidth };
}

/** Single-column list: uniform row pitch. */
function listColumns(count: number, contentW: number, pitch: number): GridLayout {
  const cols: CellBox[][] = [[]];
  for (let i = 0; i < count; i++) cols[0].push({ top: i * pitch, index: i, height: pitch });
  return { cols, colWidth: contentW };
}

/** Hit-test a content point against a layout (nearest cell when in a gap). */
function indexInLayout(layout: GridLayout, padX: number, x: number, y: number): number {
  const col = Math.floor((x - padX) / layout.colWidth);
  if (col < 0 || col >= layout.cols.length) return -1;
  const list = layout.cols[col];
  if (list.length === 0) return -1;
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const e = list[mid];
    if (y < e.top) hi = mid - 1;
    else if (y >= e.top + e.height) lo = mid + 1;
    else return e.index;
  }
  const a = list[Math.max(0, Math.min(list.length - 1, lo - 1))];
  const b = list[Math.max(0, Math.min(list.length - 1, lo))];
  if (!a) return b ? b.index : -1;
  if (!b) return a.index;
  const da = Math.abs(a.top + a.height / 2 - y);
  const db = Math.abs(b.top + b.height / 2 - y);
  return da <= db ? a.index : b.index;
}

export function GalleryScreen({ type, title }: { type: MediaType; title: string }) {
  const { items, loading } = useVaultItems(type);
  const dup = useDuplicateSummary('image');
  // Subscribe to appearance changes so themed icons/styles repaint immediately.
  useVaultStore((s) => s.appearanceVersion);
  const viewMode = useVaultStore((s) => s.viewMode);
  const sortField = useVaultStore((s) => s.sortField);
  const sortDir = useVaultStore((s) => s.sortDir);
  const gridStyle = useVaultStore((s) => s.gridStyle);
  const columns = useVaultStore((s) => s.columns);
  const monthFilter = useVaultStore((s) => s.monthFilter);
  const setViewMode = useVaultStore((s) => s.setViewMode);
  const setSortField = useVaultStore((s) => s.setSortField);
  const setSortDir = useVaultStore((s) => s.setSortDir);
  const setGridStyle = useVaultStore((s) => s.setGridStyle);
  const setColumns = useVaultStore((s) => s.setColumns);
  const setMonthFilter = useVaultStore((s) => s.setMonthFilter);
  const bump = useVaultStore((s) => s.bump);
  const simSourceId = useVaultStore((s) => s.simSourceId);
  const simSourceName = useVaultStore((s) => s.simSourceName);
  const setSimSource = useVaultStore((s) => s.setSimSource);
  const clearSimSource = useVaultStore((s) => s.clearSimSource);

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const flashRef = useRef<FlashListRef<VaultItem>>(null);
  const fastScrollRef = useRef<FastScrollerHandle>(null);
  const scrollYRef = useRef(0);
  const [favOnly, setFavOnly] = useState(false);
  const [pendingMoveIds, setPendingMoveIds] = useState<string[] | null>(null);
  const [sim, setSim] = useState<{ sourceId: string; result: SimilarityResult } | null>(null);
  const { width: winWidth, height: winHeight } = useWindowDimensions();

  const isGrid = viewMode === 'grid';
  const isVideoTab = type === 'video';

  // Month filter first, then similarity ordering
  const baseItems = useMemo(
    () => (monthFilter ? items.filter((i) => monthKeyOf(i.date_added) === monthFilter) : items),
    [items, monthFilter]
  );

  // k-NN similarity ranking (recomputed when source or vault data changes).
  // sim is tagged with its source id so stale results are ignored during swaps.
  useEffect(() => {
    if (!simSourceId) return;
    const source = baseItems.find((i) => i.id === simSourceId);
    if (!source) return;
    let alive = true;
    rankBySimilarityTo(source)
      .then((r) => {
        if (alive) setSim({ sourceId: simSourceId, result: r });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [simSourceId, baseItems]);

  const simActive = !!(sim && sim.sourceId === simSourceId && simSourceId);

  // Favorites filter narrows the working set before similarity ordering.
  const favItems = useMemo(
    () => (favOnly ? baseItems.filter((i) => !!i.favorite) : baseItems),
    [baseItems, favOnly]
  );

  const displayItems = useMemo(() => {
    if (!simActive || !sim) return favItems;
    const orderMap = new Map(sim.result.rankedIds.map((id, i) => [id, i]));
    const source = favItems.filter((i) => i.id === simSourceId);
    const ranked = favItems
      .filter((i) => orderMap.has(i.id))
      .sort((a, b) => orderMap.get(a.id)! - orderMap.get(b.id)!);
    const rest = favItems.filter((i) => !orderMap.has(i.id) && i.id !== simSourceId);
    return [...source, ...ranked, ...rest];
  }, [favItems, sim, simSourceId, simActive]);

  const displayItemsRef = useRef(displayItems);
  useEffect(() => {
    displayItemsRef.current = displayItems;
  }, [displayItems]);

  // Actual item positions captured when a drag starts (works for masonry too).
  const layoutSnapshotRef = useRef<{ x: number; y: number; w: number; h: number; index: number }[]>(
    []
  );
  const snapshotLayouts = useCallback(() => {
    const list = flashRef.current;
    if (!list) return;
    const n = displayItemsRef.current.length;
    let from = 0;
    let to = n - 1;
    try {
      const vis = list.computeVisibleIndices();
      from = Math.max(0, vis.startIndex - 200);
      to = Math.min(n - 1, vis.endIndex + 200);
    } catch {
      /* list not laid out yet — use the full range */
    }
    const snap: { x: number; y: number; w: number; h: number; index: number }[] = [];
    for (let i = from; i <= to; i++) {
      try {
        const l = list.getLayout(i);
        if (l && l.width > 0 && l.height > 0) {
          snap.push({ x: l.x, y: l.y, w: l.width, h: l.height, index: i });
        }
      } catch {
        break;
      }
    }
    layoutSnapshotRef.current = snap;
  }, []);

  // Instagram-highlights-style month groups (covers = newest item of the month)
  const monthGroups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; cover: VaultItem; count: number }>();
    for (const item of items) {
      const key = monthKeyOf(item.date_added);
      const existing = map.get(key);
      if (existing) {
        existing.count++;
        if (item.date_added > existing.cover.date_added) existing.cover = item;
      } else {
        map.set(key, { key, label: monthLabelOf(key), cover: item, count: 1 });
      }
    }
    return [...map.values()].sort((a, b) => (a.key < b.key ? 1 : -1));
  }, [items]);

  const simPercent = (id: string): number | null => {
    if (!simActive || !sim) return null;
    const s = sim.result.similarity.get(id);
    return s === undefined ? null : Math.round(s * 100);
  };

  const applyAsSource = async (item: VaultItem) => {
    if (!(await hasEmbedding(item.id))) {
      const ok = await computeAndStoreEmbedding(item);
      if (!ok) {
        Alert.alert('Not ready', 'Could not build the embedding for this image yet.');
        return;
      }
      bump();
    }
    setSimSource(item.id, item.name);
    setViewerIndex(null);
  };

  const onImport = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        allowsMultipleSelection: true,
        quality: 1,
      });
      if (res.canceled || res.assets.length === 0) return;
      setImporting(true);
      setProgress({ done: 0, total: res.assets.length, current: '' });
      const summary = await importAssets(res.assets, null, setProgress);
      bump();
      const parts = [`${summary.imported} added`];
      if (summary.skipped > 0) parts.push(`${summary.skipped} duplicate${summary.skipped > 1 ? 's' : ''} skipped`);
      if (summary.failed > 0) parts.push(`${summary.failed} failed`);
      Alert.alert('Import complete', parts.join(' · '));
    } catch (e) {
      Alert.alert('Import failed', String(e instanceof Error ? e.message : e));
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const confirmDelete = () => {
    const n = selected.size;
    if (n === 0) return;
    Alert.alert(
      `Delete ${n} item${n > 1 ? 's' : ''}?`,
      'Encrypted files will be permanently removed from the vault.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const toDelete = items.filter((i) => selected.has(i.id));
              await deleteItemRows([...selected]);
              await deleteItemFiles(toDelete);
              bump();
              setSelectMode(false);
              setSelected(new Set());
            })();
          },
        },
      ]
    );
  };

  const exitSelect = () => {
    setSelectMode(false);
    setSelected(new Set());
  };

  /** Selection-mode "Enhance…": queue every eligible selected image. */
  const onEnhanceSelected = () => {
    const picked = items.filter((i) => selected.has(i.id));
    if (picked.length === 0) return;
    void (async () => {
      const report = await enqueueItems(picked);
      const skipped = report.skippedTooLarge + report.skippedDone;
      Alert.alert(
        'Enhance queue',
        `${report.queued} queued${skipped > 0 ? `, ${skipped} skipped (too large or already done)` : ''}.${
          report.skippedFull > 0 ? ` ${report.skippedFull} skipped (queue full).` : ''
        }`,
        [{ text: 'OK', onPress: () => router.push('/enhance-queue') }]
      );
      setSelectMode(false);
      setSelected(new Set());
    })();
  };

  const onMoveToFolder = (folderId: string | null) => {
    const ids = pendingMoveIds ?? [...selected];
    if (ids.length === 0) return;
    void (async () => {
      await moveItemsToFolder(ids, folderId);
      bump();
      if (pendingMoveIds) setViewerIndex(null);
      setPendingMoveIds(null);
      setSelectMode(false);
      setSelected(new Set());
    })();
  };

  const onMoveRequest = (item: VaultItem) => {
    setPendingMoveIds([item.id]);
    setShowFolderPicker(true);
  };

  const onItemPress = (item: VaultItem) => {
    if (selectMode) {
      toggleSelected(item.id);
    } else {
      const idx = displayItems.findIndex((i) => i.id === item.id);
      if (idx >= 0) setViewerIndex(idx);
    }
  };

  // Enter select mode around a long-press. Returns whether the ensuing drag
  // should add or remove (dragging from an already-selected cell deselects).
  const selectAt = (index: number): 'add' | 'remove' => {
    snapshotLayouts();
    const item = displayItems[index];
    if (!item) return 'add';
    const already = selected.has(item.id);
    if (!selectMode) setSelectMode(true);
    const mode: 'add' | 'remove' = already ? 'remove' : 'add';
    setSelected((prev) => {
      const next = new Set(prev);
      if (mode === 'add') next.add(item.id);
      else next.delete(item.id);
      return next;
    });
    return mode;
  };

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Range select used by the drag gesture.
  const applyRange = useCallback((a: number, b: number, md: 'add' | 'remove') => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (let i = a; i <= b; i++) {
        const it = displayItemsRef.current[i];
        if (!it) continue;
        if (md === 'add') next.add(it.id);
        else next.delete(it.id);
      }
      return next;
    });
  }, []);

  // Drag-select hit-testing layout — recomputed when items or shape change.
  // Uniform grids, list and masonry all resolve to a column of cell boxes.
  const contentW = Math.max(40, winWidth - 16);
  const videoCardH = Math.round(contentW * (9 / 16)) + 56;
  const layout = useMemo<GridLayout>(() => {
    if (isVideoTab && viewMode === 'grid') {
      return gridColumns(displayItems.length, 1, contentW, videoCardH);
    }
    if (viewMode === 'list') return listColumns(displayItems.length, contentW, 78);
    if (gridStyle === 'masonry') return masonryColumns(displayItems, columns, contentW);
    const aspect = gridStyle === 'portrait' ? 3 / 4 : gridStyle === 'landscape' ? 4 / 3 : 1;
    const cellW = contentW / columns;
    const cellH = Math.round((cellW - 4) / aspect) + 4;
    return gridColumns(displayItems.length, columns, cellW, cellH);
  }, [isVideoTab, videoCardH, viewMode, gridStyle, columns, contentW, displayItems]);

  const resolveIndex = useCallback(
    (contentX: number, contentY: number, headerHeight: number) => {
      // FlashList getLayout() positions are relative to the item content
      // (after its header); the drag hook's contentY is header-adjusted, so add
      // the measured header back for snapshot hit-testing.
      const itemContentY = contentY + headerHeight;
      const snap = layoutSnapshotRef.current;
      for (let k = 0; k < snap.length; k++) {
        const b = snap[k];
        if (contentX >= b.x && contentX < b.x + b.w && itemContentY >= b.y && itemContentY < b.y + b.h) {
          return b.index;
        }
      }
      return indexInLayout(layout, 8, contentX, contentY);
    },
    [layout]
  );

  const drag = useGridDragSelect({
    resolveIndex,
    scrollYRef,
    onArm: selectAt,
    onRange: applyRange,
    onScrollBy: (dy) => {
      flashRef.current?.scrollToOffset({
        offset: Math.max(0, scrollYRef.current + dy),
        animated: false,
      });
    },
    edgeTop: 150,
    edgeBottom: winHeight - 190,
  });

  const onLongPressCell = (index: number) => drag.begin(index);
  const sortMotion = useSheetMotion(() => setSortMenuOpen(false));

  // Pinch to resize grid density (zoom in => fewer, larger cells).
  // runOnJS(true): the callback calls JS store actions — must not be workletized.

  const tileWidth = Math.max(40, (winWidth - 16) / columns - 4);

  const renderGridCell = ({ item, index }: { item: VaultItem; index: number }) => {
    const percent = simPercent(item.id);
    const aspect = STYLE_ASPECT[gridStyle as Exclude<GridStyle, 'masonry'>];
    return (
      <Pressable
        onPress={() => onItemPress(item)}
        onLongPress={() => onLongPressCell(index)}
        onPressOut={() => drag.endUnlessCaptured()}
        delayLongPress={240}
        style={({ pressed }) => [styles.cell, pressed && styles.cellPressed]}
      >
        <Thumb
          item={item}
          style={[styles.cellThumb, { aspectRatio: aspect }, selected.has(item.id) && styles.cellThumbSelected]}
          showDuration={false}
        />
        {item.type === 'video' && (
          <View style={styles.playBadge}>
            <Ionicons name="play" size={14} color="#fff" />
          </View>
        )}
        {percent !== null && !selectMode && (
          <View style={styles.simBadge}>
            <Text style={styles.simBadgeText}>{percent}%</Text>
          </View>
        )}
        {selectMode && (
          <View style={[styles.checkWrap, selected.has(item.id) && styles.checkWrapOn]}>
            {selected.has(item.id) && <Ionicons name="checkmark" size={14} color="#fff" />}
          </View>
        )}
      </Pressable>
    );
  };

  const renderMasonryCell = ({ item, index }: { item: VaultItem; index: number }) => {
    const percent = simPercent(item.id);
    const height = Math.round(tileWidth / clampRatio(ratioOf(item)));
    return (
      <Pressable
        onPress={() => onItemPress(item)}
        onLongPress={() => onLongPressCell(index)}
        onPressOut={() => drag.endUnlessCaptured()}
        delayLongPress={240}
        style={({ pressed }) => [styles.cell, pressed && styles.cellPressed]}
      >
        <Thumb
          item={item}
          style={[styles.cellThumb, { height }, selected.has(item.id) && styles.cellThumbSelected]}
          showDuration={false}
        />
        {item.type === 'video' && (
          <View style={styles.playBadge}>
            <Ionicons name="play" size={14} color="#fff" />
          </View>
        )}
        {percent !== null && !selectMode && (
          <View style={styles.simBadge}>
            <Text style={styles.simBadgeText}>{percent}%</Text>
          </View>
        )}
        {selectMode && (
          <View style={[styles.checkWrap, selected.has(item.id) && styles.checkWrapOn]}>
            {selected.has(item.id) && <Ionicons name="checkmark" size={14} color="#fff" />}
          </View>
        )}
      </Pressable>
    );
  };

  const renderRow = ({ item, index }: { item: VaultItem; index: number }) => {
    const percent = simPercent(item.id);
    return (
      <Pressable
        onPress={() => onItemPress(item)}
        onLongPress={() => onLongPressCell(index)}
        onPressOut={() => drag.endUnlessCaptured()}
        delayLongPress={240}
        style={[styles.row, selected.has(item.id) && styles.rowSelected]}
      >
        <Thumb item={item} style={styles.rowThumb} radius={8} />
        <View style={styles.rowBody}>
          <Text numberOfLines={1} style={styles.rowName}>
            {item.name}
          </Text>
          <Text numberOfLines={1} style={styles.rowSub}>
            {formatBytes(item.size)} · {formatDate(item.date_added)}
          </Text>
        </View>
        {selectMode ? (
          <View style={[styles.checkWrap, selected.has(item.id) && styles.checkWrapOn]}>
            {selected.has(item.id) && <Ionicons name="checkmark" size={14} color="#fff" />}
          </View>
        ) : percent !== null ? (
          <Text style={styles.simRowPercent}>{percent}%</Text>
        ) : (
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        )}
      </Pressable>
    );
  };

  const renderVideoCard = ({ item, index }: { item: VaultItem; index: number }) => (
    <Pressable
      onPress={() => onItemPress(item)}
      onLongPress={() => onLongPressCell(index)}
      onPressOut={() => drag.endUnlessCaptured()}
      delayLongPress={240}
      style={({ pressed }) => [
        styles.videoCard,
        selected.has(item.id) && styles.videoCardSelected,
        pressed && { opacity: 0.85 },
      ]}
    >
      <View style={styles.videoThumbWrap}>
        <Thumb item={item} radius={0} style={StyleSheet.absoluteFill} showDuration={false} />
        <View style={styles.videoPlay}>
          <Ionicons name="play" size={26} color="#fff" />
        </View>
        {item.duration_ms ? (
          <View style={styles.videoDuration}>
            <Text style={styles.videoDurationText}>{formatDuration(item.duration_ms)}</Text>
          </View>
        ) : null}
        {selectMode ? (
          <View style={[styles.checkWrap, selected.has(item.id) && styles.checkWrapOn]}>
            {selected.has(item.id) && <Ionicons name="checkmark" size={14} color="#fff" />}
          </View>
        ) : null}
      </View>
      <View style={styles.videoMeta}>
        <Text numberOfLines={1} style={styles.videoName}>
          {item.name}
        </Text>
        <Text numberOfLines={1} style={styles.videoSub}>
          {item.width && item.height ? `${item.width}×${item.height} · ` : ''}
          {formatBytes(item.size)}
        </Text>
      </View>
    </Pressable>
  );

  const renderItem = ({ item, index }: { item: VaultItem; index: number }) => (
    <MotionItem index={index} style={styles.motionCell}>
      {isVideoTab && viewMode === 'grid'
        ? renderVideoCard({ item, index })
        : viewMode === 'list'
          ? renderRow({ item, index })
          : gridStyle === 'masonry'
            ? renderMasonryCell({ item, index })
            : renderGridCell({ item, index })}
    </MotionItem>
  );

  const highlights = !selectMode && monthGroups.length >= 1 ? (
    <View style={styles.highlights}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.highlightsRow}>
        {monthGroups.map((g) => {
          const active = monthFilter === g.key;
          return (
            <Pressable
              key={g.key}
              style={styles.highlightItem}
              onPress={() => setMonthFilter(active ? null : g.key)}
            >
              <Thumb
                item={g.cover}
                radius={36}
                style={[styles.highlightCircle, active && styles.highlightCircleActive]}
                showDuration={false}
              />
              <Text numberOfLines={1} style={[styles.highlightLabel, active && styles.highlightLabelActive]}>
                {g.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  ) : null;

  return (
    <View style={styles.screen}>
      {/* Header */}
      {selectMode ? (
        <ScreenHeader
          title={`${selected.size} selected`}
          onBack={exitSelect}
          actions={
            <>
              {type === 'image' ? (
                <HeaderIconButton icon="color-wand-outline" onPress={onEnhanceSelected} round />
              ) : null}
              <HeaderIconButton
                icon="folder-open-outline"
                onPress={() => setShowFolderPicker(true)}
                round
              />
              <HeaderIconButton icon="trash-outline" color={colors.danger} onPress={confirmDelete} round />
            </>
          }
        />
      ) : (
        <ScreenHeader
          title={title}
          subtitle={
            favOnly
              ? `${displayItems.length} favorite${displayItems.length === 1 ? '' : 's'} · filtered`
              : `${baseItems.length} item${baseItems.length === 1 ? '' : 's'} · encrypted`
          }
          actions={
            <>
              {type === 'image' && dup.groups > 0 ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => router.push('/duplicates')}
                  style={({ pressed }) => [styles.dupBtn, pressed && { opacity: 0.6 }]}
                >
                  <Ionicons name="copy-outline" size={20} color={colors.accent} />
                  <View style={styles.dupBadge}>
                    <Text style={styles.dupBadgeText}>{dup.items}</Text>
                  </View>
                </Pressable>
              ) : null}
              <HeaderIconButton
                icon={favOnly ? 'heart' : 'heart-outline'}
                color={favOnly ? '#ff5d73' : colors.text}
                onPress={() => setFavOnly((v) => !v)}
                round
              />
              <HeaderIconButton
                icon="search-outline"
                onPress={() => router.push(`/search?type=${type}`)}
                round
              />
              <HeaderIconButton icon="options-outline" onPress={() => setSortMenuOpen(true)} round />
              <HeaderIconButton
                icon={viewMode === 'grid' ? 'list-outline' : 'grid-outline'}
                onPress={() => setViewMode((viewMode === 'grid' ? 'list' : 'grid') as ViewMode)}
                round
              />
              <HeaderIconButton
                icon="add-circle-outline"
                color={colors.accent}
                onPress={() => void onImport()}
                round
              />
            </>
          }
        />
      )}

      {/* Active filters */}
      {monthFilter ? (
        <Pressable style={styles.filterChip} onPress={() => setMonthFilter(null)}>
          <Ionicons name="calendar" size={13} color={colors.accent} />
          <Text style={styles.filterChipText}>{monthLabelOf(monthFilter)} — tap to clear</Text>
          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
      {simSourceId ? (
        <Pressable style={styles.simBanner} onPress={clearSimSource}>
          <Ionicons name="sparkles" size={14} color={colors.accent} />
          <Text numberOfLines={1} style={styles.simBannerText}>
            Similar to: {simSourceName ?? 'source'} — tap to clear
          </Text>
          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}

      {/* Content */}
      <View ref={drag.wrapRef} style={styles.listWrap} {...drag.wrapperProps}>
          <FlashList
            scrollEnabled={!drag.active}
            showsVerticalScrollIndicator={false}
            onContentSizeChange={(_width, height) => fastScrollRef.current?.onContentSizeChange(height)}
            onLayout={(e) => fastScrollRef.current?.onViewportLayout(e.nativeEvent.layout.height)}
            onScroll={(e) => {
              scrollYRef.current = e.nativeEvent.contentOffset.y;
              fastScrollRef.current?.onScrollEvent(e.nativeEvent);
            }}
            ref={flashRef}
            key={`${viewMode}-${gridStyle}-${columns}`}
            data={displayItems}
            numColumns={viewMode === 'grid' ? (isVideoTab ? 1 : columns) : 1}
            masonry={isGrid && gridStyle === 'masonry'}
            renderItem={renderItem}
            keyExtractor={(i) => i.id}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={<View {...drag.headerProps}>{highlights}</View>}
            ListEmptyComponent={
              loading ? (
                <GridSkeleton columns={viewMode === 'grid' ? columns : 1} count={18} />
              ) : (
                <View style={styles.empty}>
                  <Ionicons
                    name={favOnly ? 'heart-outline' : 'lock-closed-outline'}
                    size={44}
                    color={colors.textMuted}
                  />
                  <Text style={styles.emptyTitle}>
                    {favOnly ? 'No favorites yet' : monthFilter ? 'Nothing this month' : 'Your vault is empty'}
                  </Text>
                  <Text style={styles.emptyText}>
                    {favOnly
                      ? 'Open the image viewer menu and choose Add to favorites.'
                      : monthFilter
                        ? 'No media was added in this month.'
                        : 'Everything you import is encrypted on this device and visible only here.'}
                  </Text>
                  {!monthFilter && !favOnly && (
                    <Pressable style={styles.emptyButton} onPress={() => void onImport()}>
                      <Ionicons name="add" size={18} color="#fff" />
                      <Text style={styles.emptyButtonText}>Import media</Text>
                    </Pressable>
                  )}
                </View>
              )
            }
          />
          <FastScroller ref={fastScrollRef} scrollRef={flashRef} items={displayItems} />
        </View>

      {/* Sort + view options menu */}
      <Modal
        visible={sortMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={sortMotion.close}
      >
        <Animated.View style={[styles.backdrop, sortMotion.backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={sortMotion.close} />
          <Animated.View style={[styles.menuCard, sortMotion.dialogStyle]}>
            <Text style={styles.menuTitle}>Sort by</Text>
            {SORT_OPTIONS.map(([field, label]) => (
              <Pressable
                key={field}
                style={styles.menuRow}
                onPress={() => {
                  setSortField(field);
                }}
              >
                <Text style={styles.menuRowText}>{label}</Text>
                {sortField === field && (
                  <Ionicons name="checkmark" size={18} color={colors.accent} />
                )}
              </Pressable>
            ))}
            <View style={styles.menuDivider} />
            <Pressable
              style={styles.menuRow}
              onPress={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}
            >
              <Text style={styles.menuRowText}>
                Order: {sortDir === 'asc' ? 'Ascending' : 'Descending'}
              </Text>
              <Ionicons
                name={sortDir === 'asc' ? 'arrow-up' : 'arrow-down'}
                size={16}
                color={colors.textMuted}
              />
            </Pressable>
            {isGrid ? (
              <>
                <View style={styles.menuDivider} />
                <Text style={styles.menuTitle}>Grid style</Text>
                <View style={styles.styleRow}>
                  {GRID_STYLES.map(([style, label]) => (
                    <Pressable
                      key={style}
                      style={[styles.styleChip, gridStyle === style && styles.styleChipOn]}
                      onPress={() => setGridStyle(style)}
                    >
                      <Text
                        style={[
                          styles.styleChipText,
                          gridStyle === style && styles.styleChipTextOn,
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.stepperRow}>
                  <Text style={styles.menuRowText}>Columns</Text>
                  <View style={styles.stepper}>
                    <Pressable
                      hitSlop={8}
                      style={styles.stepperBtn}
                      onPress={() => setColumns(columns - 1)}
                      disabled={columns <= MIN_COLUMNS}
                    >
                      <Ionicons
                        name="remove"
                        size={18}
                        color={columns <= MIN_COLUMNS ? colors.textMuted : colors.text}
                      />
                    </Pressable>
                    <Text style={styles.stepperValue}>{columns}</Text>
                    <Pressable
                      hitSlop={8}
                      style={styles.stepperBtn}
                      onPress={() => setColumns(columns + 1)}
                      disabled={columns >= MAX_COLUMNS}
                    >
                      <Ionicons
                        name="add"
                        size={18}
                        color={columns >= MAX_COLUMNS ? colors.textMuted : colors.text}
                      />
                    </Pressable>
                  </View>
                </View>
                <Text style={styles.menuHint}>Tip: pinch the grid to resize</Text>
              </>
            ) : null}
          </Animated.View>
        </Animated.View>
      </Modal>

      {/* Import progress overlay */}
      <ImportProgressOverlay visible={importing} progress={progress} />

      {/* Viewer */}
      {viewerIndex !== null && displayItems.length > 0 && (
        <ViewerModal
          items={displayItems}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onUseAsSource={(item) => void applyAsSource(item)}
          onMoveRequest={onMoveRequest}
        />
      )}

      {/* Folder picker (move) — after viewer so it stacks on top */}
      {showFolderPicker && (
        <FolderPickerModal
          currentFolderId={pendingMoveIds && pendingMoveIds.length === 1 && viewerIndex !== null
            ? (displayItems.find((i) => i.id === pendingMoveIds[0])?.folder_id ?? null)
            : null}
          onClose={() => {
            setShowFolderPicker(false);
            setPendingMoveIds(null);
          }}
          onPick={onMoveToFolder}
        />
      )}
    </View>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  listWrap: { flex: 1 },
  motionCell: { flex: 1 },
  videoCard: {
    marginHorizontal: spacing.xs,
    marginVertical: spacing.xs,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  videoCardSelected: { borderWidth: 2, borderColor: colors.accent },
  videoThumbWrap: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceElevated },
  videoPlay: {
    position: 'absolute',
    alignSelf: 'center',
    top: '50%',
    marginTop: -26,
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoDuration: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  videoDurationText: { color: '#fff', fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  videoMeta: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 2 },
  videoName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  videoSub: { color: colors.textMuted, fontSize: 12 },
  dupBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dupBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dupBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  listContent: { paddingHorizontal: spacing.sm, paddingBottom: 32 },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    backgroundColor: colors.accentDim,
    borderRadius: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    alignSelf: 'flex-start',
  },
  filterChipText: { color: colors.text, fontSize: 13, fontWeight: '500' },
  highlights: { paddingBottom: spacing.sm },
  highlightsRow: { paddingHorizontal: spacing.md, gap: 14 },
  highlightItem: { width: 64, alignItems: 'center', gap: 4 },
  highlightCircle: { width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: colors.line },
  highlightCircleActive: { borderColor: colors.accent },
  highlightLabel: { color: colors.textMuted, fontSize: 11, fontWeight: '500' },
  highlightLabelActive: { color: colors.accent, fontWeight: '700' },
  cell: { flex: 1, padding: 2 },
  cellPressed: { opacity: 0.75 },
  cellThumb: { width: '100%', backgroundColor: colors.surfaceElevated },
  cellThumbSelected: { borderWidth: 2, borderColor: colors.accent },
  checkWrap: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.8)',
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkWrapOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  rowSelected: { borderWidth: 1, borderColor: colors.accent },
  playBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  simBadge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    backgroundColor: 'rgba(11,14,19,0.85)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  simBadgeText: { color: colors.accent, fontSize: 10, fontWeight: '700' },
  simRowPercent: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  simBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    backgroundColor: colors.accentDim,
    borderRadius: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  simBannerText: { flex: 1, color: colors.text, fontSize: 13, fontWeight: '500' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: spacing.sm,
    marginHorizontal: spacing.xs,
    marginVertical: 3,
    gap: spacing.md,
  },
  rowThumb: { width: 56, height: 56 },
  rowBody: { flex: 1, gap: 2 },
  rowName: { color: colors.text, fontSize: 15, fontWeight: '500' },
  rowSub: { color: colors.textMuted, fontSize: 12 },
  empty: { alignItems: 'center', paddingTop: 120, paddingHorizontal: 40, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: spacing.md,
  },
  emptyButtonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  menuCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    paddingVertical: spacing.sm,
    width: 300,
    paddingHorizontal: spacing.sm,
  },
  menuTitle: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  menuRowText: { color: colors.text, fontSize: 15 },
  menuHint: {
    color: colors.textMuted,
    fontSize: 11,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  menuDivider: { height: 1, backgroundColor: colors.line, marginVertical: spacing.xs },
  styleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  styleChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
  },
  styleChipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  styleChipText: { color: colors.textMuted, fontSize: 13, fontWeight: '500' },
  styleChipTextOn: { color: colors.accent, fontWeight: '700' },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minWidth: 20,
    textAlign: 'center',
  },
});
