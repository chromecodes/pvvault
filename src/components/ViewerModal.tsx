import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { File } from 'expo-file-system';
import { useVideoPlayer, VideoView } from 'expo-video';
import PagerView from 'react-native-pager-view';
import { Ionicons } from '@expo/vector-icons';
import { decryptFileTo, getMasterKey } from '@/lib/crypto';
import { mediaCacheFile } from '@/lib/cache';
import { vaultDir, deleteItemFiles } from '@/lib/vault';
import { deleteItemRows } from '@/lib/db';
import { useVaultStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';
import { ZoomableImage } from './ZoomableImage';

interface ViewerProps {
  items: VaultItem[];
  index: number;
  onClose: () => void;
  onUseAsSource?: (item: VaultItem) => void;
}

export function ViewerModal({ items, index, onClose, onUseAsSource }: ViewerProps) {
  const [page, setPage] = useState(index);
  const bump = useVaultStore((s) => s.bump);
  const item = items[page];

  const onDelete = () => {
    if (!item) return;
    Alert.alert('Delete this item?', 'It will be permanently removed from the vault.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await deleteItemRows([item.id]);
            await deleteItemFiles([item]);
            bump();
            onClose();
          })();
        },
      },
    ]);
  };

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={styles.topBar}>
          <Pressable hitSlop={12} onPress={onClose} style={styles.topBtn}>
            <Ionicons name="close" size={26} color="#fff" />
          </Pressable>
          <View style={styles.topCenter}>
            <Text numberOfLines={1} style={styles.nameText}>
              {item?.name ?? ''}
            </Text>
            <Text style={styles.countText}>
              {items.length > 0 ? `${page + 1} / ${items.length}` : ''}
            </Text>
          </View>
          <Pressable hitSlop={12} onPress={onDelete} style={styles.topBtn}>
            <Ionicons name="trash-outline" size={22} color={colors.danger} />
          </Pressable>
        </View>
        {onUseAsSource && item ? (
          <Pressable style={styles.simSourceBtn} onPress={() => onUseAsSource(item)}>
            <Ionicons name="sparkles" size={15} color={colors.accent} />
            <Text style={styles.simSourceBtnText}>Sort vault by similar to this</Text>
          </Pressable>
        ) : null}

        <PagerView
          style={styles.pager}
          initialPage={index}
          onPageSelected={(e) => setPage(e.nativeEvent.position)}
        >
          {items.map((it, idx) => (
            <View key={it.id} style={styles.pageWrap}>
              <MediaPage item={it} shouldLoad={Math.abs(idx - page) <= 1} isActive={idx === page} />
            </View>
          ))}
        </PagerView>
      </View>
    </Modal>
  );
}

function MediaPage({
  item,
  shouldLoad,
  isActive,
}: {
  item: VaultItem;
  shouldLoad: boolean;
  isActive: boolean;
}) {
  if (item.type === 'video') {
    return <VideoPage item={item} shouldLoad={shouldLoad} isActive={isActive} />;
  }
  return <ImagePage item={item} shouldLoad={shouldLoad} />;
}

function useDecryptedMedia(item: VaultItem, shouldLoad: boolean): string | null {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    if (!shouldLoad) return;
    let alive = true;
    (async () => {
      try {
        const dest = mediaCacheFile(item.id, item.ext);
        if (!dest.exists) {
          const key = await getMasterKey();
          const enc = new File(vaultDir, item.file_path);
          await decryptFileTo(enc, dest, key);
        }
        if (alive) setUri(dest.uri);
      } catch (e) {
        console.warn('decrypt failed', e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [item, shouldLoad]);
  return uri;
}

function ImagePage({ item, shouldLoad }: { item: VaultItem; shouldLoad: boolean }) {
  const uri = useDecryptedMedia(item, shouldLoad);
  if (!uri) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.hintText}>Decrypting…</Text>
      </View>
    );
  }
  return <ZoomableImage uri={uri} style={StyleSheet.absoluteFill} />;
}

function VideoPage({
  item,
  shouldLoad,
  isActive,
}: {
  item: VaultItem;
  shouldLoad: boolean;
  isActive: boolean;
}) {
  const uri = useDecryptedMedia(item, shouldLoad);
  const player = useVideoPlayer(null);

  useEffect(() => {
    if (uri) {
      player.replace({ uri });
    }
  }, [uri, player]);

  useEffect(() => {
    if (!isActive) player.pause();
  }, [isActive, player]);

  return (
    <View style={styles.videoWrap}>
      {uri ? (
        <VideoView player={player} contentFit="contain" nativeControls style={styles.video} />
      ) : (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.hintText}>Decrypting video…</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 46,
    paddingBottom: 8,
  },
  topBtn: { width: 40, alignItems: 'center' },
  topCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  nameText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  countText: { color: 'rgba(255,255,255,0.6)', fontSize: 12, marginTop: 1 },
  simSourceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    alignSelf: 'center',
    backgroundColor: colors.accentDim,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
    marginBottom: 6,
  },
  simSourceBtnText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  pager: { flex: 1 },
  pageWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  hintText: { color: colors.textMuted, fontSize: 13 },
  videoWrap: { flex: 1, backgroundColor: '#000' },
  video: { flex: 1 },
});
