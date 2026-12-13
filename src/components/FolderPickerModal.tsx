import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createFolder, listFolders } from '@/lib/db';
import { colors, spacing, createThemedStyles} from '@/lib/theme';
import { TextInputModal } from './TextInputModal';
import { useSheetMotion } from './motion';
import Animated from 'react-native-reanimated';

interface Props {
  /** Folder the items currently live in (disabled as a target) */
  currentFolderId?: string | null;
  onClose: () => void;
  onPick: (folderId: string | null) => void;
}

interface Crumb {
  id: string | null;
  name: string;
}

/**
 * Navigable folder tree for choosing a move destination.
 * Mount conditionally (unmount resets navigation state).
 */
export function FolderPickerModal({ currentFolderId, onClose, onPick }: Props) {
  const [cursor, setCursor] = useState<string | null>(currentFolderId ?? null);
  const [path, setPath] = useState<Crumb[]>([{ id: null, name: 'Vault root' }]);
  const [subfolders, setSubfolders] = useState<{ id: string; name: string }[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    listFolders(cursor)
      .then((folders) => {
        if (alive) setSubfolders(folders.map((f) => ({ id: f.id, name: f.name })));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cursor]);

  const enter = (folder: { id: string; name: string }) => {
    setCursor(folder.id);
    setPath((p) => [...p, { id: folder.id, name: folder.name }]);
  };

  const jumpTo = (index: number) => {
    setCursor(path[index].id);
    setPath((p) => p.slice(0, index + 1));
  };

  const create = async (name: string) => {
    const folder = await createFolder(name, cursor);
    setSubfolders((s) => [...s, { id: folder.id, name: folder.name }].sort((a, b) => a.name.localeCompare(b.name)));
  };

  const isCurrent = cursor !== null && cursor === currentFolderId;
  const motion = useSheetMotion(onClose);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={motion.close}>
      <Animated.View style={[styles.backdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} />
        <Animated.View style={[styles.card, motion.dialogStyle]}>
          <Text style={styles.title}>Move to folder</Text>

          {/* Breadcrumb */}
          <View style={styles.crumbs}>
            {path.map((c, i) => (
              <Pressable key={`${c.id ?? 'root'}-${i}`} onPress={() => jumpTo(i)} hitSlop={6}>
                <Text style={[styles.crumb, i === path.length - 1 && styles.crumbActive]} numberOfLines={1}>
                  {c.name}
                  {i < path.length - 1 ? '  ›' : ''}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.list}>
            {subfolders.length === 0 ? (
              <Text style={styles.empty}>No subfolders here</Text>
            ) : (
              subfolders.map((f) => (
                <Pressable key={f.id} style={styles.row} onPress={() => enter(f)}>
                  <Ionicons name="folder" size={18} color={colors.accent} />
                  <Text numberOfLines={1} style={styles.rowText}>
                    {f.name}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </Pressable>
              ))
            )}
            <Pressable style={styles.row} onPress={() => setCreating(true)}>
              <Ionicons name="add-circle-outline" size={18} color={colors.textMuted} />
              <Text style={[styles.rowText, { color: colors.textMuted }]}>New folder</Text>
            </Pressable>
          </View>

          <View style={styles.buttons}>
            <Pressable style={styles.button} onPress={onClose}>
              <Text style={[styles.buttonText, { color: colors.textMuted }]}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.button, isCurrent && styles.buttonDisabled]}
              onPress={() => {
                if (isCurrent) return;
                onPick(cursor);
                onClose();
              }}
            >
              <Text style={[styles.buttonText, { color: colors.accent }, isCurrent && { opacity: 0.4 }]}>
                Move here
              </Text>
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>

      {creating && (
      <TextInputModal
        title="New folder"
        placeholder="Folder name"
        onClose={() => setCreating(false)}
        onSubmit={(name) => void create(name)}
      />
      )}
    </Modal>
  );
}

const styles = createThemedStyles({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    padding: spacing.lg,
    width: 320,
    maxHeight: '70%',
    gap: spacing.md,
  },
  title: { color: colors.text, fontSize: 16, fontWeight: '600' },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
  crumb: { color: colors.textMuted, fontSize: 13, maxWidth: 110 },
  crumbActive: { color: colors.text, fontWeight: '600' },
  list: { maxHeight: 300 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.xs,
  },
  rowText: { color: colors.text, fontSize: 15, flex: 1 },
  empty: { color: colors.textMuted, fontSize: 13, paddingVertical: spacing.md },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.lg },
  button: { paddingHorizontal: spacing.sm, paddingVertical: 6 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
