import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useVaultStore } from '@/lib/store';
import { createFolder, deleteFolder, folderItemCounts, listFolders } from '@/lib/db';
import { enqueueZipFiles } from '@/lib/import-queue';
import { TextInputModal } from '@/components/TextInputModal';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';
import type { Folder } from '@/lib/types';

/** Root-level folder overview. Long-press a folder for actions. */
export default function FoldersScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);

  const [folders, setFolders] = useState<Folder[]>([]);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [f, c] = await Promise.all([listFolders(null), folderItemCounts()]);
      if (!alive) return;
      setFolders(f);
      setCounts(c);
    })();
    return () => {
      alive = false;
    };
  }, [dataVersion]);

  const onCreate = async (name: string) => {
    await createFolder(name, null);
    bump();
  };

  const onDelete = (folder: Folder) => {
    Alert.alert(
      `Delete "${folder.name}"?`,
      'Media inside will become unfiled (still in Images/Videos). Subfolders move up one level.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteFolder(folder.id).then(bump);
          },
        },
      ]
    );
  };

  const onImportZip = async () => {
    try {
      const { File } = await import('expo-file-system');
      const picked = await File.pickFileAsync({ multipleFiles: true });
      if (picked.canceled || !picked.result || picked.result.length === 0) return;
      const enqueued = await enqueueZipFiles(picked.result, null);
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

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Folders"
        subtitle={`${folders.length} folder${folders.length === 1 ? '' : 's'} · organize your vault`}
        actions={
          <>
            <HeaderIconButton icon="create-outline" onPress={() => setCreating(true)} round />
            <HeaderIconButton
              icon="archive-outline"
              onPress={() => void onImportZip()}
              color={colors.accent}
              round
            />
          </>
        }
      />

      <FlashList
        data={folders}
        keyExtractor={(f) => f.id}
        renderItem={({ item }) => (
          <Pressable
            style={styles.row}
            onPress={() => router.push(`/folder/${item.id}`)}
            onLongPress={() => onDelete(item)}
          >
            <View style={styles.rowIcon}>
              <Ionicons name="folder" size={20} color={colors.accent} />
            </View>
            <View style={styles.rowBody}>
              <Text numberOfLines={1} style={styles.rowName}>
                {item.name}
              </Text>
              <Text style={styles.rowSub}>
                {counts.get(item.id) ?? 0} item{counts.get(item.id) === 1 ? '' : 's'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        )}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="folder-open-outline" size={44} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No folders yet</Text>
            <Text style={styles.emptyText}>
              Create folders to organize your media, or import a .zip archive and its folder
              structure is recreated inside the vault.
            </Text>
          </View>
        }
      />

      {creating && (
      <TextInputModal
        title="New folder"
        placeholder="Folder name"
        onClose={() => setCreating(false)}
        onSubmit={(name) => void onCreate(name)}
      />
      )}
    </View>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  listContent: { paddingHorizontal: spacing.sm, paddingBottom: 32 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginHorizontal: spacing.xs,
    marginVertical: 3,
    gap: spacing.md,
  },
  rowIcon: {
    width: 42,
    height: 42,
    borderRadius: radius.sm,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  rowName: { color: colors.text, fontSize: 15, fontWeight: '500' },
  rowSub: { color: colors.textMuted, fontSize: 12 },
  empty: { alignItems: 'center', paddingTop: 110, paddingHorizontal: 40, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
