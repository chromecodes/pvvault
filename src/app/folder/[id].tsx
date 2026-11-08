import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View , useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FlashList , FlashListRef } from '@shopify/flash-list';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Thumb } from '@/components/Thumb';
import { useDragSelection } from '@/hooks/useDragSelection';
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
import { importAssets, importZip, deleteItemFiles, isZipFile, type ImportProgress } from '@/lib/vault';
import { colors, spacing } from '@/lib/theme';
import type { Folder, VaultItem } from '@/lib/types';

/** Contents of one folder: subfolders + media grid, with select/move/delete. */
export default function FolderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const folderId = id as string;

  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [selDragActive, setSelDragActive] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const flashRef = useRef<FlashListRef<VaultItem>>(null);
  const scrollYRef = useRef(0);
  const listPageYRef = useRef(0);
  const slotWRef = useRef(0);
  const rowHRef = useRef(0);
  const selAnchorRef = useRef(-1);
  const selModeRef = useRef<'add' | 'remove'>('add');
  const selLastIdxRef = useRef(-1);

  const [folder, setFolder] = useState<Folder | null>(null);
  const [subfolders, setSubfolders] = useState<Folder[]>([]);
  const [subCounts, setSubCounts] = useState<Map<string, number>>(new Map());
  const [items, setItems] = useState<VaultItem[]>([]);
  const displayItemsRef = useRef(items);
  const itemsRef = useRef(items);

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [f, subs, counts, folderItems] = await Promise.all([
        getFolder(folderId),
        listFolders(folderId),
        folderItemCounts(),
        listItemsInFolder(folderId, 'dateAdded', 'desc'),
      ]);
      if (!alive) return;
      setFolder(f);
      setSubfolders(subs);
      setSubCounts(counts);
      setItems(folderItems);
    })();
    return () => {
      alive = false;
    };
  }, [folderId, dataVersion]);

  useEffect(() => {
    displayItemsRef.current = items;
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    slotWRef.current = Math.max(40, (winWidth - 24) / 3);
    rowHRef.current = Math.max(40, (winWidth - 24) / 3) + 4;
  }, [winWidth]);

  const indexFromPoint = useCallback((pageX: number, pageY: number): number => {
    const contentX = pageX - 14;
    const contentY = pageY - listPageYRef.current + scrollYRef.current;
    const col = Math.max(0, Math.min(2, Math.floor(contentX / slotWRef.current)));
    const row = Math.max(0, Math.floor(contentY / rowHRef.current));
    const idx = row * 3 + col;
    return idx < itemsRef.current.length ? idx : -1;
  }, [itemsRef]);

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
      const picked = await File.pickFileAsync();
      if (picked.canceled || !picked.result) return;
      const pickedFile = picked.result;
      if (!(await isZipFile(pickedFile))) {
        Alert.alert('Not a ZIP', 'Please pick a .zip archive.');
        return;
      }
      setImporting(true);
      setProgress({ done: 0, total: 1, current: '', phase: 'extract' });
      const summary = await importZip(pickedFile.uri, folderId, setProgress);
      bump();
      const parts = [`${summary.imported} added`];
      if (summary.skipped > 0) parts.push(`${summary.skipped} duplicates skipped`);
      if (summary.failed > 0) parts.push(`${summary.failed} failed`);
      Alert.alert('Import complete', parts.join(' · '));
    } catch (e) {
      if (e instanceof Error && e.message) Alert.alert('Import failed', e.message);
    } finally {
      setImporting(false);
      setProgress(null);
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

  const applyRange = useCallback(
    (a: number, b: number, md: 'add' | 'remove') => {
      setSelected((prev) => {
        const next = new Set(prev);
        for (let i = a; i <= b; i++) {
          const it = items[i];
          if (!it) continue;
          if (md === 'add') next.add(it.id);
          else next.delete(it.id);
        }
        return next;
      });
    },
    [items]
  );
  const { pan: selectPan } = useDragSelection({
    itemsRef: itemsRef,
    columns: 3,
    slotW: Math.max(40, (winWidth - 24) / 3),
    slotH: Math.max(40, (winWidth - 24) / 3) + 4,
    contentPaddingX: 14,
    contentPaddingTop: 0,
    scrollYRef,
    edgeTopY: 140,
    edgeBottomY: winHeight - 150,
    setScrollEnabled,
    onArm: () => {},
    onRange: applyRange,
    onEnd: () => {},
    edgeScroll: (dy) => {
      flashRef.current?.scrollToOffset({
        offset: Math.max(0, scrollYRef.current + dy),
        animated: false,
      });
    },
  });

  const renderItem = ({ item }: { item: VaultItem }) => (
    <Pressable
      onPress={() => onItemPress(item)}
      onLongPress={() => {
        if (!selectMode) {
          setSelectMode(true);
          setSelected(new Set([item.id]));
        } else toggleSelected(item.id);
      }}
      style={styles.cell}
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
  );

  const total = items.length + subfolders.reduce((acc, s) => acc + (subCounts.get(s.id) ?? 0), 0);

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.headerSafe}>
        {selectMode ? (
          <View style={styles.header}>
            <Pressable
              hitSlop={12}
              onPress={() => {
                setSelectMode(false);
                setSelected(new Set());
              }}
              style={styles.headerBtn}
            >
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
            <Pressable hitSlop={12} onPress={() => router.back()} style={styles.headerBtn}>
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </Pressable>
            <View style={styles.headerTitleWrap}>
              <Text numberOfLines={1} style={styles.headerTitle}>
                {folder?.name ?? '…'}
              </Text>
              <Text style={styles.headerCount}>
                {items.length} item{items.length === 1 ? '' : 's'}
                {subfolders.length > 0 ? ` · ${subfolders.length} folder${subfolders.length === 1 ? '' : 's'}` : ''}
                {' · '}{total} total
              </Text>
            </View>
            <Pressable hitSlop={10} onPress={() => setCreating(true)} style={styles.headerBtn}>
              <Ionicons name="create-outline" size={22} color={colors.text} />
            </Pressable>
            <Pressable hitSlop={10} onPress={() => void onImportZip()} style={styles.headerBtn}>
              <Ionicons name="archive-outline" size={22} color={colors.text} />
            </Pressable>
            <Pressable hitSlop={10} onPress={() => void onImport()} style={styles.headerBtn}>
              <Ionicons name="add-circle-outline" size={24} color={colors.accent} />
            </Pressable>
          </View>
        )}
      </SafeAreaView>

      <FlashList
        data={items}
        keyExtractor={(i) => i.id}
        numColumns={3}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          subfolders.length > 0 ? (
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
          ) : null
        }
        ListEmptyComponent={
          subfolders.length === 0 ? (
            <View style={styles.empty}>
              <Ionicons name="folder-open-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyText}>This folder is empty. Import media or create subfolders.</Text>
            </View>
          ) : null
        }
      />

      {/* Selection drag overlay */}
      {selDragActive && items.length > 0 && (
        <View
          style={styles.selOverlay}
          onTouchMove={(e) => {
            const { pageX, pageY } = e.nativeEvent;
            const idx = indexFromPoint(pageX, pageY);
            if (idx === selLastIdxRef.current || idx < 0) return;
            selLastIdxRef.current = idx;
            const a = Math.min(selAnchorRef.current, idx);
            const b = Math.max(selAnchorRef.current, idx);
            const md = selModeRef.current;
            setSelected((prev) => {
              const next = new Set(prev);
              for (let i = a; i <= b; i++) {
                const it = items[i];
                if (!it) continue;
                if (md === 'add') next.add(it.id);
                else next.delete(it.id);
              }
              return next;
            });
            if (pageY < 140) flashRef.current?.scrollToOffset({ offset: Math.max(0, scrollYRef.current - 18), animated: false });
            else if (pageY > winHeight - 200) flashRef.current?.scrollToOffset({ offset: scrollYRef.current + 18, animated: false });
          }}
          onTouchEnd={() => {
            setSelDragActive(false);
            setScrollEnabled(true);
          }}
        >
          <View style={{ flex: 1 }} />
        </View>
      )}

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
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '700' },
  headerCount: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  headerBtn: { width: 34, alignItems: 'center' },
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
  cell: { flex: 1, padding: 2 },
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
  selOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100 },
});
