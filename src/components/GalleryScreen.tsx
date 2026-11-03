import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
import { FlashList } from '@shopify/flash-list';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from './Thumb';
import { ViewerModal } from './ViewerModal';
import { useVaultItems } from '@/hooks/useVaultItems';
import { useVaultStore } from '@/lib/store';
import { importAssets, deleteItemFiles, type ImportProgress } from '@/lib/vault';
import { deleteItemRows } from '@/lib/db';
import { formatBytes, formatDate } from '@/lib/format';
import { colors, spacing } from '@/lib/theme';
import type { MediaType, SortField, VaultItem, ViewMode } from '@/lib/types';

const SORT_OPTIONS: [SortField, string][] = [
  ['dateAdded', 'Date added'],
  ['dateTaken', 'Date taken'],
  ['name', 'Name'],
  ['size', 'Size'],
];

export function GalleryScreen({ type, title }: { type: MediaType; title: string }) {
  const items = useVaultItems(type);
  const viewMode = useVaultStore((s) => s.viewMode);
  const sortField = useVaultStore((s) => s.sortField);
  const sortDir = useVaultStore((s) => s.sortDir);
  const setViewMode = useVaultStore((s) => s.setViewMode);
  const setSortField = useVaultStore((s) => s.setSortField);
  const setSortDir = useVaultStore((s) => s.setSortDir);
  const bump = useVaultStore((s) => s.bump);

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const { width } = useWindowDimensions();

  const columns = useMemo(() => {
    return Math.max(2, Math.min(6, Math.floor(width / 130)));
  }, [width]);

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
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
      const summary = await importAssets(res.assets, setProgress);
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

  const openViewer = (item: VaultItem) => {
    const idx = items.findIndex((i) => i.id === item.id);
    if (idx >= 0) setViewerIndex(idx);
  };

  const onItemPress = (item: VaultItem) => {
    if (selectMode) toggleSelected(item.id);
    else openViewer(item);
  };

  const onItemLongPress = (item: VaultItem) => {
    if (!selectMode) {
      setSelectMode(true);
      setSelected(new Set([item.id]));
    } else {
      toggleSelected(item.id);
    }
  };

  const renderItem = ({ item }: { item: VaultItem }) => {
    if (viewMode === 'grid') {
      return (
        <Pressable
          onPress={() => onItemPress(item)}
          onLongPress={() => onItemLongPress(item)}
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
    }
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
        ) : (
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        )}
      </Pressable>
    );
  };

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
            <Pressable hitSlop={12} onPress={confirmDelete} style={styles.headerBtn}>
              <Ionicons name="trash-outline" size={22} color={colors.danger} />
            </Pressable>
          </View>
        ) : (
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle}>{title}</Text>
              <Text style={styles.headerCount}>
                {items.length} item{items.length === 1 ? '' : 's'} · encrypted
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

      {/* Content */}
      <FlashList
        key={viewMode === 'grid' ? `grid-${columns}` : 'list'}
        data={items}
        numColumns={viewMode === 'grid' ? columns : 1}
        renderItem={renderItem}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="lock-closed-outline" size={44} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>Your vault is empty</Text>
            <Text style={styles.emptyText}>
              Everything you import is encrypted on this device and visible only here.
            </Text>
            <Pressable style={styles.emptyButton} onPress={() => void onImport()}>
              <Ionicons name="add" size={18} color="#fff" />
              <Text style={styles.emptyButtonText}>Import media</Text>
            </Pressable>
          </View>
        }
      />

      {/* Sort menu */}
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
          </View>
        </Pressable>
      </Modal>

      {/* Import progress overlay */}
      <Modal visible={importing} transparent animationType="fade" onRequestClose={() => {}}>
        <View style={styles.overlay}>
          <View style={styles.progressCard}>
            <ActivityIndicator color={colors.accent} size="large" />
            <Text style={styles.progressTitle}>Encrypting…</Text>
            <Text style={styles.progressText}>
              {progress ? `${progress.done} / ${progress.total}` : ''}
            </Text>
            {progress?.current ? (
              <Text numberOfLines={1} style={styles.progressFile}>
                {progress.current}
              </Text>
            ) : null}
            <Text style={styles.progressNote}>AES-256-GCM · on-device</Text>
          </View>
        </View>
      </Modal>

      {/* Viewer */}
      {viewerIndex !== null && items.length > 0 && (
        <ViewerModal
          items={items}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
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
  listContent: { paddingHorizontal: spacing.sm, paddingBottom: 32 },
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
  rowSelected: { borderWidth: 1, borderColor: colors.accent },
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
    width: 280,
  },
  menuTitle: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
  },
  menuRowText: { color: colors.text, fontSize: 15 },
  menuDivider: { height: 1, backgroundColor: colors.line, marginVertical: spacing.xs },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center' },
  progressCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 16,
    padding: spacing.xl,
    width: 280,
    alignItems: 'center',
    gap: spacing.sm,
  },
  progressTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  progressText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  progressFile: { color: colors.textMuted, fontSize: 12, maxWidth: 220 },
  progressNote: { color: colors.textMuted, fontSize: 11, marginTop: spacing.xs },
});
