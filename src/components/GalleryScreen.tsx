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
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { ViewerModal } from './ViewerModal';
import { FolderPickerModal } from './FolderPickerModal';
import { ImportProgressOverlay } from './ImportProgressOverlay';
import { useVaultItems } from '@/hooks/useVaultItems';
import { useVaultStore, MAX_COLUMNS, MIN_COLUMNS } from '@/lib/store';
import { importAssets, deleteItemFiles, type ImportProgress } from '@/lib/vault';
import { deleteItemRows, hasEmbedding, moveItemsToFolder } from '@/lib/db';
import { computeAndStoreEmbedding, rankBySimilarityTo, type SimilarityResult } from '@/lib/embeddings';
import { formatBytes, formatDate } from '@/lib/format';
import { colors, spacing } from '@/lib/theme';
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

export function GalleryScreen({ type, title }: { type: MediaType; title: string }) {
  const items = useVaultItems(type);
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
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const flashRef = useRef<FlashListRef<VaultItem>>(null);
  const scrollYRef = useRef(0);
  const dragAnchorRef = useRef(0);
  const listPageYRef = useRef(0);
  const slotWRef = useRef(0);
  const rowHRef = useRef(0);
  const dragModeRef = useRef<'add' | 'remove'>('add');
  const dragArmedRef = useRef(false);
  const activatedRef = useRef(false);
  const lastHoverRef = useRef(-1);
  const [pendingMoveIds, setPendingMoveIds] = useState<string[] | null>(null);
  const [sim, setSim] = useState<{ sourceId: string; result: SimilarityResult } | null>(null);
  const { width: winWidth, height: winHeight } = useWindowDimensions();

  const isGrid = viewMode === 'grid';
  const dragSelectSupported = isGrid && gridStyle !== 'masonry';

  useEffect(() => {
    slotWRef.current = Math.max(40, (winWidth - 16) / columns);
    const baseH = gridStyle === 'portrait'
      ? (slotWRef.current * 4) / 3
      : gridStyle === 'landscape'
        ? (slotWRef.current * 3) / 4
        : slotWRef.current;
    rowHRef.current = baseH + 4;
  }, [winWidth, columns, gridStyle]);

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

  const displayItems = useMemo(() => {
    if (!simActive || !sim) return baseItems;
    const orderMap = new Map(sim.result.rankedIds.map((id, i) => [id, i]));
    const source = baseItems.filter((i) => i.id === simSourceId);
    const ranked = baseItems
      .filter((i) => orderMap.has(i.id))
      .sort((a, b) => orderMap.get(a.id)! - orderMap.get(b.id)!);
    const rest = baseItems.filter((i) => !orderMap.has(i.id) && i.id !== simSourceId);
    return [...source, ...ranked, ...rest];
  }, [baseItems, sim, simSourceId, simActive]);

  const displayItemsRef = useRef(displayItems);
  const selDragRef = useRef<{ startX: number; startY: number; mode: 'add' | 'remove'; moved: boolean } | null>(null);

  const itemAtPoint = useCallback((pageX: number, pageY: number): number => {
    const contentX = pageX - 10;
    const contentY = pageY - listPageYRef.current + scrollYRef.current - 10;
    const col = Math.max(0, Math.min(columns - 1, Math.floor(contentX / slotWRef.current)));
    const row = Math.max(0, Math.floor(contentY / rowHRef.current));
    const idx = row * columns + col;
    return idx < displayItemsRef.current.length ? idx : -1;
  }, [columns]);
  useEffect(() => {
    displayItemsRef.current = displayItems;
  }, [displayItems]);

  useEffect(() => {
    displayItemsRef.current = displayItems;
  }, [displayItems]);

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
    if (selectMode) toggleSelected(item.id);
    else {
      const idx = displayItems.findIndex((i) => i.id === item.id);
      if (idx >= 0) setViewerIndex(idx);
    }
  };

  const onItemLongPress = (item: VaultItem) => {
    const idx = displayItems.findIndex((i) => i.id === item.id);
    if (idx < 0) return;
    const wasSelected = selected.has(item.id);
    const md: 'add' | 'remove' = wasSelected ? 'remove' : 'add';
    if (!selectMode) {
      setSelectMode(true);
      setSelected(new Set(md === 'add' ? [item.id] : []));
    } else if (md === 'add' && !wasSelected) {
      setSelected((prev) => new Set([...prev, item.id]));
    }
    if (dragSelectSupported) {
      dragAnchorRef.current = idx;
      dragModeRef.current = md;
      dragArmedRef.current = true;
      activatedRef.current = false;
      lastHoverRef.current = idx;
      setScrollEnabled(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // PC-style drag selection (uniform grids, select mode only)
  const applyRange = useCallback(
    (a: number, b: number, md: 'add' | 'remove') => {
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
    },
    []
  );
  // Pinch to resize grid density (zoom in => fewer, larger cells).
  // runOnJS(true): the callback calls JS store actions — must not be workletized.
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onEnd((e) => {
      if (!isGrid) return;
      if (e.scale > 1.15) setColumns(columns - 1);
      else if (e.scale < 0.87) setColumns(columns + 1);
    });

  const tileWidth = Math.max(40, (winWidth - 16) / columns - 4);
  const clampRatio = (r: number) => Math.max(0.45, Math.min(2.4, r));

  const renderGridCell = ({ item }: { item: VaultItem }) => {
    const percent = simPercent(item.id);
    const aspect = STYLE_ASPECT[gridStyle as Exclude<GridStyle, 'masonry'>];
    return (
      <Pressable
        onPress={() => onItemPress(item)}
        onLongPress={() => onItemLongPress(item)}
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

  const renderMasonryCell = ({ item }: { item: VaultItem }) => {
    const percent = simPercent(item.id);
    const height = Math.round(tileWidth / clampRatio(ratioOf(item)));
    return (
      <Pressable
        onPress={() => onItemPress(item)}
        onLongPress={() => onItemLongPress(item)}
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

  const renderRow = ({ item }: { item: VaultItem }) => {
    const percent = simPercent(item.id);
    return (
      <Pressable
        onPress={() => onItemPress(item)}
        onLongPress={() => onItemLongPress(item)}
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

  const renderItem = ({ item }: { item: VaultItem }) =>
    viewMode === 'list' ? renderRow({ item }) : gridStyle === 'masonry' ? renderMasonryCell({ item }) : renderGridCell({ item });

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
      <SafeAreaView edges={['top']} style={styles.headerSafe}>
        {selectMode ? (
          <View style={styles.header}>
            <Pressable hitSlop={12} onPress={exitSelect} style={styles.headerBtn}>
              <Ionicons name="close" size={24} color={colors.text} />
            </Pressable>
            <Text style={styles.headerTitle}>{selected.size} selected</Text>
            <Pressable hitSlop={12} onPress={() => setShowFolderPicker(true)} style={styles.headerBtn}>
              <Ionicons name="folder-open-outline" size={22} color={colors.text} />
            </Pressable>
            <Pressable hitSlop={12} onPress={confirmDelete} style={styles.headerBtn}>
              <Ionicons name="trash-outline" size={22} color={colors.danger} />
            </Pressable>
          </View>
        ) : (
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle}>{title}</Text>
              <Text style={styles.headerCount}>
                {baseItems.length} item{baseItems.length === 1 ? '' : 's'} · encrypted
              </Text>
            </View>
            <Pressable hitSlop={10} onPress={() => setSortMenuOpen(true)} style={styles.headerBtn}>
              <Ionicons name="options-outline" size={22} color={colors.text} />
            </Pressable>
            <Pressable
              hitSlop={10}
              onPress={() => setViewMode((viewMode === 'grid' ? 'list' : 'grid') as ViewMode)}
              style={styles.headerBtn}
            >
              <Ionicons
                name={viewMode === 'grid' ? 'list-outline' : 'grid-outline'}
                size={22}
                color={colors.text}
              />
            </Pressable>
            <Pressable hitSlop={10} onPress={() => void onImport()} style={styles.headerBtn}>
              <Ionicons name="add-circle-outline" size={24} color={colors.accent} />
            </Pressable>
          </View>
        )}
      </SafeAreaView>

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

      {/* Content — when select mode is on, the parent captures ALL touches so
          the user can drag-select or tap-select without the FlashList competing */}
      <View
        style={{ flex: 1 }}
        onStartShouldSetResponderCapture={() => selectMode}
        onMoveShouldSetResponderCapture={() => selectMode}
        onResponderGrant={(e) => {
          const { pageX, pageY } = e.nativeEvent;
          const idx = itemAtPoint(pageX, pageY);
          const md: 'add' | 'remove' = idx >= 0 && displayItems[idx] && selected.has(displayItems[idx].id) ? 'remove' : 'add';
          selDragRef.current = { startX: pageX, startY: pageY, mode: md, moved: false };
          if (idx >= 0) applyRange(idx, idx, md);
        }}
        onResponderMove={(e) => {
          const d = selDragRef.current;
          if (!d) return;
          const { pageX, pageY } = e.nativeEvent;
          if (!d.moved && Math.abs(pageX - d.startX) < 12 && Math.abs(pageY - d.startY) < 12) return;
          d.moved = true;
          const contentX = pageX - 10;
          const contentY = pageY - listPageYRef.current + scrollYRef.current - 10;
          const col = Math.max(0, Math.min(columns - 1, Math.floor(contentX / slotWRef.current)));
          const row = Math.max(0, Math.floor(contentY / rowHRef.current));
          const idx = Math.min(displayItems.length - 1, row * columns + col);
          if (idx !== lastHoverRef.current) {
            lastHoverRef.current = idx;
            const a = Math.min(dragAnchorRef.current, idx);
            const b = Math.max(dragAnchorRef.current, idx);
            applyRange(a, b, d.mode);
          }
          if (pageY < 140) flashRef.current?.scrollToOffset({ offset: Math.max(0, scrollYRef.current - 16), animated: false });
          else if (pageY > winHeight - 200) flashRef.current?.scrollToOffset({ offset: scrollYRef.current + 16, animated: false });
        }}
        onResponderRelease={() => {
          selDragRef.current = null;
          setScrollEnabled(true);
        }}
      >
        <View style={styles.listWrap}>
          <FlashList
            onLayout={(e) => {
              listPageYRef.current = e.nativeEvent.layout.y;
            }}
            scrollEnabled={false}
            onScroll={(e) => {
              scrollYRef.current = e.nativeEvent.contentOffset.y;
            }}
            ref={flashRef}
            key={`${viewMode}-${gridStyle}-${columns}`}
            data={displayItems}
            numColumns={viewMode === 'grid' ? columns : 1}
            masonry={isGrid && gridStyle === 'masonry'}
            renderItem={renderItem}
            keyExtractor={(i) => i.id}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={highlights}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Ionicons name="lock-closed-outline" size={44} color={colors.textMuted} />
                <Text style={styles.emptyTitle}>{monthFilter ? 'Nothing this month' : 'Your vault is empty'}</Text>
                <Text style={styles.emptyText}>
                  {monthFilter
                    ? 'No media was added in this month.'
                    : 'Everything you import is encrypted on this device and visible only here.'}
                </Text>
                {!monthFilter && (
                  <Pressable style={styles.emptyButton} onPress={() => void onImport()}>
                    <Ionicons name="add" size={18} color="#fff" />
                    <Text style={styles.emptyButtonText}>Import media</Text>
                  </Pressable>
                )}
              </View>
            }
          />
        </View>
      </View>

      {/* Sort + view options menu */}
      <Modal
        visible={sortMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSortMenuOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setSortMenuOpen(false)}>
          <View style={styles.menuCard}>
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
          </View>
        </Pressable>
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

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  headerSafe: { backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  headerTitleWrap: { flex: 1 },
  headerTitle: { color: colors.text, fontSize: 22, fontWeight: '700' },
  headerCount: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  headerBtn: { width: 34, alignItems: 'center' },
  listWrap: { flex: 1 },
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
