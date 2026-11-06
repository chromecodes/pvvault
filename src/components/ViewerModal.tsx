import { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import PagerView from 'react-native-pager-view';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { deleteItemFiles, mediaFileFor } from '@/lib/vault';
import { deleteItemRows, getFolder } from '@/lib/db';
import { useVaultStore } from '@/lib/store';
import { colors, spacing } from '@/lib/theme';
import { formatBytes, formatDate, formatDuration } from '@/lib/format';
import type { VaultItem } from '@/lib/types';
import { ZoomableImage } from './ZoomableImage';

interface ViewerProps {
  items: VaultItem[];
  index: number;
  onClose: () => void;
  onUseAsSource?: (item: VaultItem) => void;
  onMoveRequest?: (item: VaultItem) => void;
}

export function ViewerModal({ items, index, onClose, onUseAsSource, onMoveRequest }: ViewerProps) {
  const [page, setPage] = useState(index);
  const [chrome, setChrome] = useState(true);
  const [showInfo, setShowInfo] = useState(false);
  const bump = useVaultStore((s) => s.bump);
  const item = items[page];
  const isVideo = item?.type === 'video';

  // swipe-down-to-dismiss state (applies to image pages)
  const dragY = useSharedValue(0);
  const backdrop = useSharedValue(1);

  const onDismissDrag = (dy: number) => {
    dragY.value = dy;
    backdrop.value = Math.max(0.1, 1 - Math.abs(dy) / 450);
  };

  const onDismissEnd = (dy: number, vy: number) => {
    if (Math.abs(dy) > 170 || Math.abs(vy) > 1000) {
      onClose();
    } else {
      dragY.value = withTiming(0);
      backdrop.value = withTiming(1);
    }
  };

  const pageStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  const bgStyle = useAnimatedStyle(() => ({
    opacity: backdrop.value,
  }));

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
        {/* dimmable backdrop */}
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, bgStyle]} />

        <PagerView
          style={styles.pager}
          initialPage={index}
          pageMargin={10}
          onPageSelected={(e) => setPage(e.nativeEvent.position)}
        >
          {items.map((it, idx) => (
            <Animated.View key={it.id} style={[styles.pageWrap, pageStyle]}>
              <MediaPage
                item={it}
                shouldLoad={Math.abs(idx - page) <= 1}
                isActive={idx === page}
                onTap={() => setChrome((c) => !c)}
                onDismissDrag={onDismissDrag}
                onDismissEnd={onDismissEnd}
              />
            </Animated.View>
          ))}
        </PagerView>

        {/* Top chrome */}
        {chrome && (
          <View style={styles.topBar} pointerEvents="box-none">
            <Pressable hitSlop={12} onPress={onClose} style={styles.topBtn}>
              <Ionicons name="close" size={26} color="#fff" />
            </Pressable>
            <View style={styles.topCenter} pointerEvents="none">
              <Text style={styles.countText}>
                {items.length > 0 ? `${page + 1} / ${items.length}` : ''}
              </Text>
            </View>
            <View style={styles.topBtn} />
          </View>
        )}

        {/* Bottom action bar */}
        {chrome && item && (
          <View style={styles.actionBar} pointerEvents="box-none">
            <ActionButton
              icon="information-circle-outline"
              label="Info"
              onPress={() => setShowInfo(true)}
            />
            {!isVideo && onUseAsSource && (
              <ActionButton
                icon="sparkles-outline"
                label="Similar"
                onPress={() => onUseAsSource(item)}
              />
            )}
            {onMoveRequest && (
              <ActionButton
                icon="folder-open-outline"
                label="Move"
                onPress={() => onMoveRequest(item)}
              />
            )}
            <ActionButton icon="trash-outline" label="Delete" danger onPress={onDelete} />
          </View>
        )}

        {/* Details sheet */}
        {showInfo && item && (
          <InfoSheet
            item={item}
            onClose={() => setShowInfo(false)}
            onMove={
              onMoveRequest
                ? () => {
                    setShowInfo(false);
                    onMoveRequest(item);
                  }
                : undefined
            }
          />
        )}

      </View>
    </Modal>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  danger,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <Pressable style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.6 }]} onPress={onPress}>
      <Ionicons name={icon} size={22} color={danger ? colors.danger : '#fff'} />
      <Text style={[styles.actionLabel, danger && { color: colors.danger }]}>{label}</Text>
    </Pressable>
  );
}

function MediaPage({
  item,
  shouldLoad,
  isActive,
  onTap,
  onDismissDrag,
  onDismissEnd,
}: {
  item: VaultItem;
  shouldLoad: boolean;
  isActive: boolean;
  onTap?: () => void;
  onDismissDrag?: (dy: number) => void;
  onDismissEnd?: (dy: number, vy: number) => void;
}) {
  if (item.type === 'video') {
    return <VideoPage item={item} shouldLoad={shouldLoad} isActive={isActive} />;
  }
  return <ImagePage item={item} shouldLoad={shouldLoad} onTap={onTap} onDismissDrag={onDismissDrag} onDismissEnd={onDismissEnd} />;
}

function ImagePage({
  item,
  shouldLoad,
  onTap,
  onDismissDrag,
  onDismissEnd,
}: {
  item: VaultItem;
  shouldLoad: boolean;
  onTap?: () => void;
  onDismissDrag?: (dy: number) => void;
  onDismissEnd?: (dy: number, vy: number) => void;
}) {
  const file = mediaFileFor(item);
  if (!shouldLoad) {
    return (
      <View style={styles.center}>
        <Text style={styles.hintText}>Swipe</Text>
      </View>
    );
  }
  if (!file.exists) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
        <Text style={styles.hintText}>File missing</Text>
      </View>
    );
  }
  return (
    <ZoomableImage
      uri={file.uri}
      style={StyleSheet.absoluteFill}
      onTap={onTap}
      onDismissDrag={onDismissDrag}
      onDismissEnd={onDismissEnd}
    />
  );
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
  const file = mediaFileFor(item);
  const player = useVideoPlayer(file.exists && shouldLoad ? file.uri : null, (p) => {
    p.loop = false;
  });

  useEffect(() => {
    if (!isActive) player.pause();
  }, [isActive, player]);

  return (
    <View style={styles.videoWrap}>
      <VideoView
        player={player}
        contentFit="contain"
        nativeControls
        style={styles.video}
      />
    </View>
  );
}

function InfoSheet({
  item,
  onClose,
  onMove,
}: {
  item: VaultItem;
  onClose: () => void;
  onMove?: () => void;
}) {
  const [folderName, setFolderName] = useState<string | null>(
    item.folder_id ? null : 'Unfiled'
  );

  useEffect(() => {
    if (!item.folder_id) return;
    let alive = true;
    getFolder(item.folder_id)
      .then((f) => {
        if (alive) setFolderName(f?.name ?? '—');
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item]);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          <Text numberOfLines={1} style={styles.sheetTitle}>
            {item.name}
          </Text>
          <View style={styles.infoRows}>
            <InfoRow label="Type" value={item.type === 'video' ? 'Video' : 'Image'} />
            <InfoRow label="Size" value={formatBytes(item.size)} />
            {item.width && item.height ? (
              <InfoRow label="Dimensions" value={`${item.width} × ${item.height}`} />
            ) : null}
            {item.duration_ms ? (
              <InfoRow label="Duration" value={formatDuration(item.duration_ms)} />
            ) : null}
            <InfoRow label="Added" value={formatDate(item.date_added)} />
            <InfoRow label="Folder" value={folderName ?? '…'} />
            <InfoRow label="Encryption" value="App sandbox + device encryption" />
          </View>
          {onMove && (
            <Pressable style={styles.sheetMoveBtn} onPress={onMove}>
              <Ionicons name="folder-open-outline" size={18} color={colors.accent} />
              <Text style={styles.sheetMoveText}>Move to folder</Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text numberOfLines={1} style={styles.infoValue}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  pager: { flex: 1 },
  pageWrap: { flex: 1 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 46,
    paddingBottom: 10,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  topBtn: { width: 40, alignItems: 'center' },
  topCenter: { flex: 1, alignItems: 'center' },
  countText: { color: 'rgba(255,255,255,0.9)', fontSize: 14, fontWeight: '600' },
  actionBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 34,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  actionBtn: { alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 4 },
  actionLabel: { color: '#fff', fontSize: 11, fontWeight: '500' },
  videoWrap: { flex: 1, backgroundColor: '#000' },
  video: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  hintText: { color: colors.textMuted, fontSize: 13 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surfaceElevated,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    paddingBottom: 30,
    gap: spacing.md,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: 4,
  },
  sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  infoRows: { gap: 8 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.lg },
  infoLabel: { color: colors.textMuted, fontSize: 13 },
  infoValue: { color: colors.text, fontSize: 13, fontWeight: '500', flexShrink: 1 },
  sheetMoveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  sheetMoveText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
});
