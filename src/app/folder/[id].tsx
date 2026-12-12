/* eslint-disable react-hooks/refs -- drag-select wrapper props are consumed
 * during render (ref + responder handlers). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View , useWindowDimensions } from 'react-native';
import { FlashList , FlashListRef } from '@shopify/flash-list';
import { FastScroller, type FastScrollerHandle } from '@/components/FastScroller';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/nav';
import { Thumb } from '@/components/Thumb';
import { GridSkeleton } from '@/components/Skeleton';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { MotionItem } from '@/components/motion';
import { useGridDragSelect } from '@/hooks/useDragSelection';
import { ViewerModal } from '@/components/ViewerModal';
import { FolderPickerModal } from '@/components/FolderPickerModal';
import { ImportProgressOverlay } from '@/components/ImportProgressOverlay';
import { TextInputModal } from '@/components/TextInputModal';
import { useVaultStore } from '@/lib/store';
import {
  createFolder,
  deleteFolder,
  deleteItemRows,
  folderItemCounts,
  getFolder,
  listFolders,
  listItemsInFolder,
  moveItemsToFolder,
} from '@/lib/db';
import { importAssets, deleteItemFiles, type ImportProgress } from '@/lib/vault';
import { enqueueZipFiles } from '@/lib/import-queue';
import { diag, diagSpan } from '@/lib/diag-log';
import { colors, spacing, createThemedStyles} from '@/lib/theme';
import type { Folder, VaultItem } from '@/lib/types';

/** Contents of one folder: subfolders + media grid, with select/move/delete. */
export default function FolderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const folderId = id as string;

  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);
  useVaultStore((s) => s.appearanceVersion);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const flashRef = useRef<FlashListRef<VaultItem>>(null);
  const fastScrollRef = useRef<FastScrollerHandle>(null);
  const scrollYRef = useRef(0);

  const [folder, setFolder] = useState<Folder | null>(null);
  const [subfolders, setSubfolders] = useState<Folder[]>([]);
  const [subCounts, setSubCounts] = useState<Map<string, number>>(new Map());
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loading, setLoading] = useState(true);
  const displayItemsRef = useRef(items);
  const itemsRef = useRef(items);
  const layoutSnapshotRef = useRef<{ x: number; y: number; w: number; h: number; index: number }[]>(
    []
  );

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);

  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [f, subs, counts, folderItems] = await diagSpan(
          'folder-load',
          `folder ${folderId}`,
          { dataVersion, retryNonce },
          async () =>
            await Promise.all([
              getFolder(folderId),
              listFolders(folderId),
              folderItemCounts(),
              listItemsInFolder(folderId, 'dateAdded', 'desc'),
            ])
        );
        if (!alive) return;
        setFolder(f);
        setSubfolders(subs);
        setSubCounts(counts);
        setItems(folderItems);
        setLoading(false);
      } catch (e) {
        diag.error('folder-load', `folder ${folderId} load failed: ${String(e)}`);
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [folderId, dataVersion, retryNonce]);

  // Self-healing: a folder load left unresolved past 5s (lost native callback
  // during a back-gesture transition, cancelled race) retries automatically
  // instead of leaving permanent skeletons until the app is killed.
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => {
      diag.warn('folder-load', 'load unresolved after 5s — retrying', {
        folderId,
        dataVersion,
        items: items.length,
      });
      setRetryNonce((n) => n + 1);
    }, 5000);
    return () => clearTimeout(t);
  }, [loading, dataVersion, folderId, items.length]);

  useEffect(() => {
    displayItemsRef.current = items;
    itemsRef.current = items;
  }, [items]);

  const toggleSelected = (itemId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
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
      const summary = await importAssets(res.assets, folderId, setProgress);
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

  const onImportZip = async () => {
    try {
      const { File } = await import('expo-file-system');
      const picked = await File.pickFileAsync({ multipleFiles: true });
      if (picked.canceled || !picked.result || picked.result.length === 0) return;
      const enqueued = await enqueueZipFiles(picked.result, folderId);
      bump();
      if (enqueued === 0) {
        Alert.alert('Not a ZIP', 'Please pick .zip archives.');
      } else if (enqueued < picked.result.length) {
        Alert.alert(
          'Queued',
          `${enqueued} of ${picked.result.length} archives queued — the rest were not .zip files.`
        );
      } else {
        Alert.alert(
          'Queued',
          `${enqueued} archive${enqueued === 1 ? '' : 's'} will import in the background.`
        );
      }
    } catch (e) {
      if (e instanceof Error && e.message) Alert.alert('Import failed', e.message);
    }
  };

  const onMoveToFolder = (target: string | null) => {
    if (selected.size === 0) return;
    void (async () => {
      await moveItemsToFolder([...selected], target);
      bump();
      setSelectMode(false);
      setSelected(new Set());
    })();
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

  const onCreateFolder = async (name: string) => {
    await createFolder(name, folderId);
    bump();
  };

  const onItemPress = (item: VaultItem) => {
    if (selectMode) toggleSelected(item.id);
    else {
      const idx = items.findIndex((i) => i.id === item.id);
      if (idx >= 0) setViewerIndex(idx);
    }
  };

  const applyRange = useCallback((a: number, b: number, md: 'add' | 'remove') => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (let i = a; i <= b; i++) {
        const it = itemsRef.current[i];
        if (!it) continue;
        if (md === 'add') next.add(it.id);
        else next.delete(it.id);
      }
      return next;
    });
  }, []);

  // Long-press enters select mode; dragging then range-selects neighbour cells.
  const selectAt = (index: number): 'add' | 'remove' => {
    const list = flashRef.current;
    if (list) {
      const n = displayItemsRef.current.length;
      const snap: { x: number; y: number; w: number; h: number; index: number }[] = [];
      for (let i = 0; i < n; i++) {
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
    }
    const item = itemsRef.current[index];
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

  const dragCellW = Math.max(40, (winWidth - 16) / 3);
  const resolveIndex = useCallback(
    (contentX: number, contentY: number, headerHeight: number) => {
      // FlashList item coordinates exclude the list header, so restore it for
      // snapshot hit-testing (the hook's contentY is header-adjusted).
      const itemContentY = contentY + headerHeight;
      const snap = layoutSnapshotRef.current;
      for (let k = 0; k < snap.length; k++) {
        const b = snap[k];
        if (contentX >= b.x && contentX < b.x + b.w && itemContentY >= b.y && itemContentY < b.y + b.h) {
          return b.index;
        }
      }
      const col = Math.floor((contentX - 8) / dragCellW);
      if (col < 0 || col >= 3) return -1;
      const row = Math.floor(contentY / dragCellW);
      const idx = row * 3 + col;
      return idx >= 0 && idx < displayItemsRef.current.length ? idx : -1;
    },
    [dragCellW]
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

  const renderItem = ({ item, index }: { item: VaultItem; index: number }) => (
    <MotionItem index={index} style={styles.cell}>
    <Pressable
      onPress={() => onItemPress(item)}
      onLongPress={() => drag.begin(index)}
      onPressOut={() => drag.endUnlessCaptured()}
      delayLongPress={240}
      style={styles.cellInner}
    >
      <Thumb
        item={item}
        style={[styles.cellThumb, selected.has(item.id) && styles.cellThumbSelected]}
        showDuration={false}
      />
      {item.type === 'video' && (
        <View style={styles.playBadge}>
          <Ionicons name="play" size={14} color="#fff" />
        </View>
      )}
      {selectMode && (
        <View style={[styles.checkWrap, selected.has(item.id) && styles.checkWrapOn]}>
          {selected.has(item.id) && <Ionicons name="checkmark" size={14} color="#fff" />}
        </View>
      )}
    </Pressable>
    </MotionItem>
  );

  const total = items.length + subfolders.reduce((acc, s) => acc + (subCounts.get(s.id) ?? 0), 0);

  return (
    <View style={styles.screen}>
      {selectMode ? (
        <ScreenHeader
          title={`${selected.size} selected`}
          onBack={() => {
            setSelectMode(false);
            setSelected(new Set());
          }}
          actions={
            <>
              <HeaderIconButton icon="folder-open-outline" onPress={() => setShowFolderPicker(true)} round />
              <HeaderIconButton icon="trash-outline" color={colors.danger} onPress={confirmDelete} round />
            </>
          }
        />
      ) : (
        <ScreenHeader
          title={folder?.name ?? '…'}
          subtitle={`${items.length} item${items.length === 1 ? '' : 's'}${
            subfolders.length > 0
              ? ` · ${subfolders.length} folder${subfolders.length === 1 ? '' : 's'}`
              : ''
          } · ${total} total`}
          onBack={() => goBack('/folders')}
          actions={
            <>
              <HeaderIconButton icon="create-outline" onPress={() => setCreating(true)} round />
              <HeaderIconButton icon="archive-outline" onPress={() => void onImportZip()} round />
              <HeaderIconButton
                icon="search-outline"
                onPress={() => router.push('/search')}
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

      <View ref={drag.wrapRef} style={styles.listWrap} {...drag.wrapperProps}>
      <FlashList
        data={items}
        keyExtractor={(i) => i.id}
        numColumns={3}
        renderItem={renderItem}
        scrollEnabled={!drag.active}
        onScroll={(e) => {
          scrollYRef.current = e.nativeEvent.contentOffset.y;
          fastScrollRef.current?.onScrollEvent(e.nativeEvent);
        }}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View {...drag.headerProps}>
          {subfolders.length > 0 ? (
            <View style={styles.subfolders}>
              {subfolders.map((s) => (
                <Pressable
                  key={s.id}
                  style={styles.subfolderRow}
                  onPress={() => router.push(`/folder/${s.id}`)}
                  onLongPress={() =>
                    Alert.alert(`Delete "${s.name}"?`, 'Its media becomes unfiled; its subfolders move up.', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: () => void deleteFolder(s.id).then(bump),
                      },
                    ])
                  }
                >
                  <Ionicons name="folder" size={20} color={colors.accent} />
                  <Text numberOfLines={1} style={styles.subfolderName}>
                    {s.name}
                  </Text>
                  <Text style={styles.subfolderCount}>{subCounts.get(s.id) ?? 0}</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </Pressable>
              ))}
              <View style={styles.divider} />
            </View>
          ) : null}
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <GridSkeleton columns={3} count={9} />
          ) : subfolders.length === 0 ? (
            <View style={styles.empty}>
              <Ionicons name="folder-open-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyText}>This folder is empty. Import media or create subfolders.</Text>
            </View>
          ) : null
        }
      />
      <FastScroller ref={fastScrollRef} scrollRef={flashRef} items={items} />
      </View>

      {showFolderPicker && (
        <FolderPickerModal
          currentFolderId={folderId}
          onClose={() => setShowFolderPicker(false)}
          onPick={onMoveToFolder}
        />
      )}
      {creating && (
        <TextInputModal
          title="New subfolder"
          placeholder="Folder name"
          onClose={() => setCreating(false)}
          onSubmit={(name) => void onCreateFolder(name)}
        />
      )}
      <ImportProgressOverlay visible={importing} progress={progress} />

      {viewerIndex !== null && items.length > 0 && (
        <ViewerModal items={items} index={viewerIndex} onClose={() => setViewerIndex(null)} />
      )}
    </View>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  listWrap: { flex: 1 },
  listContent: { paddingHorizontal: spacing.sm, paddingBottom: 32 },
  subfolders: { paddingHorizontal: spacing.xs, paddingBottom: spacing.sm },
  subfolderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.xs,
  },
  subfolderName: { color: colors.text, fontSize: 15, flex: 1 },
  subfolderCount: { color: colors.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  divider: { height: 1, backgroundColor: colors.line, marginTop: spacing.xs },
  cell: { flex: 1 },
  cellInner: { flex: 1, padding: 2 },
  cellThumb: { aspectRatio: 1, width: '100%' },
  cellThumbSelected: { borderWidth: 2, borderColor: colors.accent },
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
  empty: { alignItems: 'center', paddingTop: 90, paddingHorizontal: 40, gap: 10 },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
