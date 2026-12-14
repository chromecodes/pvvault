import { useEffect, useState } from 'react';
import { Alert, BackHandler, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import PagerView from 'react-native-pager-view';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { deleteItemFiles, mediaFileFor } from '@/lib/vault';
import { deleteItemRows, getFolder, setFavorite } from '@/lib/db';
import { parseFileMeta } from '@/lib/metadata';
import { parseExifDate } from '@/lib/exif';
import { useVaultStore } from '@/lib/store';
import { diag } from '@/lib/diag-log';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';
import { formatBytes, formatDate, formatDuration } from '@/lib/format';
import type { VaultItem } from '@/lib/types';
import { enqueueItems } from '@/lib/upscale-queue';
import { useUpscale, type EnhanceEligibility } from '@/hooks/useUpscale';
import { ZoomableImage } from './ZoomableImage';
import { VideoPlayer } from './VideoPlayer';
import { useSheetMotion } from './motion';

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
  useVaultStore((s) => s.appearanceVersion);
  const item = items[page];
  const isVideo = item?.type === 'video';

  // Enhance (v1.2): single-flight, foreground-only; the hook cancels on
  // unmount/background. The stored original is never modified — the
  // upscaled file is a cache artifact swapped in for display only.
  const upscale = useUpscale();
  const enhanceEligibility: EnhanceEligibility | null =
    !isVideo && item ? upscale.eligibilityFor(item) : null;
  const enhanceAvailable = enhanceEligibility === 'ready' || enhanceEligibility === 'too-large';
  const isEnhancing = !!item && upscale.isBusy(item.id);
  const shownEnhancedUri = item ? upscale.enhancedUri(item.id) : null;

  // Favorite star: optimistic local mirror + DB write, so the heart flips
  // instantly and the grid picks it up on the next bump().
  const [favOverrides, setFavOverrides] = useState<Record<string, boolean>>({});
  const isFav = item ? (favOverrides[item.id] ?? !!item.favorite) : false;

  // Version toggle (since 1.2.3): a preserved 2× enhanced version exists on
  // disk per item; the viewer displays it by default and this per-item state
  // flips the display back to the original. `revert` (Info sheet) removes
  // the enhanced file entirely.
  const [showOriginal, setShowOriginal] = useState<Record<string, boolean>>({});
  const showingOriginal = item ? !!showOriginal[item.id] : false;
  const toggleVersion = () => {
    if (!item) return;
    setShowOriginal((m) => ({ ...m, [item.id]: !showingOriginal }));
  };
  const toggleFavorite = () => {
    if (!item) return;
    const next = !isFav;
    setFavOverrides((m) => ({ ...m, [item.id]: next }));
    void setFavorite(item.id, next)
      .then(() => bump())
      .catch(() => {
        setFavOverrides((m) => ({ ...m, [item.id]: !next }));
      });
  };

  // Consume the hardware/gesture back press while the viewer is open. RN's
  // Modal normally routes back to onRequestClose, but on some devices the
  // edge-swipe gesture also reaches the navigation stack underneath — popping
  // the screen out from under an open modal (observed as permanent gray
  // skeletons afterwards). Consuming here guarantees a single, explicit close.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      diag.info('viewer', 'back consumed by viewer');
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  // Recorder: correlate the gray screen with viewer open/close transitions.
  useEffect(() => {
    diag.info('viewer', 'open', { index, items: items.length });
    return () => diag.info('viewer', 'close');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- log once per open with open-time values
  }, []);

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

  // Share the version currently displayed — the preserved 2× enhanced file
  // when active, otherwise the stored original.
  const onShare = () => {
    if (!item) return;
    void (async () => {
      try {
        if (!(await Sharing.isAvailableAsync())) return;
        const enhancedUri = showingOriginal ? null : upscale.enhancedUri(item.id);
        const uri = enhancedUri ?? mediaFileFor(item).uri;
        const mimeType = enhancedUri ? 'image/jpeg' : item.mime || 'image/jpeg';
        await Sharing.shareAsync(uri, { mimeType, dialogTitle: 'Share image' });
      } catch {
        /* user dismissed the share sheet — non-fatal */
      }
    })();
  };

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
      {/* Android modals live in a separate native window outside the app-level
        * GestureHandlerRootView. Without a root view inside the modal, RNGH
        * never attaches the viewer's pinch/pan/tap handlers (zoom was silently
        * dead). Keep this as the modal's direct child. */}
      <GestureHandlerRootView style={styles.root}>
        {/* dimmable backdrop */}
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, bgStyle]} />

        <PagerView
          style={styles.pager}
          initialPage={index}
          pageMargin={10}
          onPageSelected={(e) => setPage(e.nativeEvent.position)}
        >
          {items.map((it, idx) => {
            // Only mount media for nearby pages — a vault can hold thousands of
            // items and rendering every player/image would stall the viewer.
            const near = Math.abs(idx - page) <= 2;
            // Far pages are inert placeholders — and deliberately NOT
            // Animated.Views. Wrapping every page in the shared `pageStyle`
            // registered a Reanimated style updater per item (thousands on a
            // real vault, all updated on every dismiss-drag frame) and made
            // each open/close a Fabric mount storm over the full item count.
            // That was the memory bomb behind the popup-close OOM crashes.
            if (!near) {
              return <View key={it.id} style={styles.pageWrap} />;
            }
            return (
              <Animated.View key={it.id} style={[styles.pageWrap, pageStyle]}>
                <MediaPage
                  item={it}
                  shouldLoad={Math.abs(idx - page) <= 1}
                  isActive={idx === page}
                  displayUriOverride={showOriginal[it.id] ? null : upscale.enhancedUri(it.id)}
                  onTap={() => setChrome((c) => !c)}
                  onDismissDrag={onDismissDrag}
                  onDismissEnd={onDismissEnd}
                />
              </Animated.View>
            );
          })}
        </PagerView>

        {/* Enhance status overlay: live tile progress, then the version toggle */}
        {item && !isVideo && (isEnhancing || shownEnhancedUri) && (
          <View style={styles.enhanceChipRow} pointerEvents="box-none">
            {isEnhancing ? (
              <View style={styles.enhanceChip} pointerEvents="none">
                <Ionicons name="sparkles" size={13} color={colors.accent} />
                <Text style={styles.enhanceChipText}>
                  Enhancing · tile {upscale.progress?.tile ?? 0}/{upscale.progress?.tiles ?? '…'}
                </Text>
              </View>
            ) : shownEnhancedUri ? (
              <Pressable
                style={[styles.enhanceChip, styles.enhanceChipAction]}
                onPress={toggleVersion}
                accessibilityLabel={
                  showingOriginal ? 'Show enhanced version' : 'Show original version'
                }
              >
                <Ionicons
                  name="swap-horizontal"
                  size={13}
                  color={showingOriginal ? colors.textMuted : colors.ok}
                />
                <Text
                  style={[
                    styles.enhanceChipText,
                    { color: showingOriginal ? colors.textMuted : colors.ok },
                  ]}
                >
                  {showingOriginal ? 'Original · tap for enhanced 2×' : 'Enhanced 2× · tap for original'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}

        {/* Quiet failure notice (fail closed — the original stays visible) */}
        {upscale.notice && (
          <View style={styles.enhanceNoticeWrap} pointerEvents="none">
            <Text style={styles.enhanceNoticeText}>{upscale.notice}</Text>
          </View>
        )}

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
            {item ? (
              <Pressable hitSlop={12} onPress={toggleFavorite} style={styles.topBtn}>
                <Ionicons
                  name={isFav ? 'heart' : 'heart-outline'}
                  size={24}
                  color={isFav ? '#ff5d73' : '#fff'}
                />
              </Pressable>
            ) : (
              <View style={styles.topBtn} />
            )}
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
            <ActionButton icon="share-outline" label="Share" onPress={onShare} />
            {!isVideo && onUseAsSource && (
              <ActionButton
                icon="sparkles-outline"
                label="Similar"
                onPress={() => onUseAsSource(item)}
              />
            )}
            {enhanceAvailable && (
              <ActionButton
                icon="color-wand-outline"
                label="Enhance"
                disabled={isEnhancing || enhanceEligibility === 'too-large'}
                onPress={() => void upscale.run(item)}
              />
            )}
            {enhanceAvailable && enhanceEligibility === 'ready' && !isEnhancing && (
              <ActionButton
                icon="list-circle-outline"
                label="Queue"
                onPress={() => {
                  void enqueueItems([item]).then((r) => {
                    // Batch took over — drop any interactive run/result so the
                    // queue owns this item's output from here on.
                    if (r.queued > 0) upscale.cancel();
                  });
                }}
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
            onRemoveEnhanced={
              !isVideo && upscale.hasEnhanced(item.id)
                ? () => {
                    upscale.revert(item.id);
                    setShowOriginal((m) => ({ ...m, [item.id]: false }));
                  }
                : undefined
            }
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

      </GestureHandlerRootView>
    </Modal>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  danger,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      disabled={disabled}
      style={({ pressed }) => [
        styles.actionBtn,
        pressed && { opacity: 0.6 },
        disabled && { opacity: 0.35 },
      ]}
      onPress={onPress}
    >
      <Ionicons name={icon} size={22} color={danger ? colors.danger : '#fff'} />
      <Text style={[styles.actionLabel, danger && { color: colors.danger }]}>{label}</Text>
    </Pressable>
  );
}

function MediaPage({
  item,
  shouldLoad,
  isActive,
  displayUriOverride,
  onTap,
  onDismissDrag,
  onDismissEnd,
}: {
  item: VaultItem;
  shouldLoad: boolean;
  isActive: boolean;
  /** Upscaled cache artifact to display instead of the original (or null). */
  displayUriOverride?: string | null;
  onTap?: () => void;
  onDismissDrag?: (dy: number) => void;
  onDismissEnd?: (dy: number, vy: number) => void;
}) {
  if (item.type === 'video') {
    if (!shouldLoad) return <View style={styles.center} />;
    return <VideoPage item={item} isActive={isActive} />;
  }
  return (
    <ImagePage
      item={item}
      shouldLoad={shouldLoad}
      displayUriOverride={displayUriOverride}
      onTap={onTap}
      onDismissDrag={onDismissDrag}
      onDismissEnd={onDismissEnd}
    />
  );
}

function ImagePage({
  item,
  shouldLoad,
  displayUriOverride,
  onTap,
  onDismissDrag,
  onDismissEnd,
}: {
  item: VaultItem;
  shouldLoad: boolean;
  displayUriOverride?: string | null;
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
      uri={displayUriOverride ?? file.uri}
      style={StyleSheet.absoluteFill}
      onTap={onTap}
      onDismissDrag={onDismissDrag}
      onDismissEnd={onDismissEnd}
    />
  );
}

function VideoPage({ item, isActive }: { item: VaultItem; isActive: boolean }) {
  return <VideoPlayer item={item} isActive={isActive} />;
}

const ORIENTATION: Record<number, string> = {
  1: 'Normal',
  2: 'Mirror horizontal',
  3: 'Rotate 180°',
  4: 'Mirror vertical',
  5: 'Mirror horizontal + 270° CW',
  6: 'Rotate 90° CW',
  7: 'Mirror horizontal + 90° CW',
  8: 'Rotate 270° CW',
};
const EXPOSURE_PROGRAM: Record<number, string> = {
  0: 'Not defined',
  1: 'Manual',
  2: 'Program AE',
  3: 'Aperture priority',
  4: 'Shutter priority',
  5: 'Creative',
  6: 'Action',
  7: 'Portrait',
  8: 'Landscape',
};
const METERING: Record<number, string> = {
  0: 'Unknown',
  1: 'Average',
  2: 'Center-weighted',
  3: 'Spot',
  4: 'Multi-spot',
  5: 'Pattern',
  6: 'Partial',
  255: 'Other',
};

function round1(value: unknown): string {
  const v = Number(value);
  if (!Number.isFinite(v)) return String(value);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function formatExposure(t: unknown): string | null {
  const v = Number(t);
  if (!Number.isFinite(v) || v <= 0) return null;
  return v >= 1 ? `${round1(v)} s` : `1/${Math.round(1 / v)} s`;
}

function formatStamp(s: string): string {
  const t = parseExifDate(s);
  return t ? formatDate(t) : s;
}

/** Human-readable rendering of a single EXIF field. */
function exifDisplay(name: string, value: string | number): string {
  const num = Number(value);
  switch (name) {
    case 'ExposureTime':
      return formatExposure(value) ?? String(value);
    case 'FNumber':
      return `f/${round1(value)}`;
    case 'ApertureValue':
    case 'MaxApertureValue':
      return Number.isFinite(num) ? `f/${round1(Math.pow(2, num / 2))}` : String(value);
    case 'FocalLength':
    case 'FocalLengthIn35mmFormat':
      return `${round1(value)} mm`;
    case 'ExposureCompensation':
      return `${num >= 0 ? '+' : ''}${round1(value)} EV`;
    case 'Orientation':
      return ORIENTATION[num] ?? String(value);
    case 'ResolutionUnit':
      return num === 2 ? 'inches' : num === 3 ? 'cm' : String(value);
    case 'Flash':
      return num === 0 ? 'Did not fire' : num & 1 ? 'Fired' : 'Did not fire';
    case 'ExposureProgram':
      return EXPOSURE_PROGRAM[num] ?? String(value);
    case 'MeteringMode':
      return METERING[num] ?? String(value);
    case 'WhiteBalance':
      return num === 0 ? 'Auto' : num === 1 ? 'Manual' : String(value);
    case 'ExposureMode':
      return ['Auto', 'Manual', 'Bracket'][num] ?? String(value);
    case 'SceneCaptureType':
      return ['Standard', 'Landscape', 'Portrait', 'Night'][num] ?? String(value);
    case 'ColorSpace':
      return num === 1 ? 'sRGB' : num === 0xffff ? 'Adobe RGB' : String(value);
    case 'GPSAltitude':
      return `${round1(value)} m`;
    case 'DateTime':
    case 'DateTimeOriginal':
    case 'DateTimeDigitized':
      return formatStamp(String(value));
    default:
      return String(value);
  }
}

function InfoSheet({
  item,
  onClose,
  onRemoveEnhanced,
  onMove,
}: {
  item: VaultItem;
  onClose: () => void;
  onRemoveEnhanced?: () => void;
  onMove?: () => void;
}) {
  const [folderName, setFolderName] = useState<string | null>(item.folder_id ? null : 'Unfiled');
  const [copied, setCopied] = useState<string | null>(null);
  const [rawOpen, setRawOpen] = useState(false);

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

  const meta = parseFileMeta(item.meta_json);
  const exif = meta?.exif ?? null;
  const extras = meta?.extras ?? null;
  const sidecar = meta?.sidecar ?? null;

  const copy = async (key: string, value: string) => {
    try {
      const Clipboard = await import('expo-clipboard');
      await Clipboard.setStringAsync(value);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200);
    } catch {
      try {
        await Share.share({ message: value });
      } catch {
        /* ignore */
      }
    }
  };

  const fileRows: [string, string][] = [
    ['Type', item.type === 'video' ? 'Video' : 'Image'],
    ['Size', formatBytes(item.size)],
    ...(item.width && item.height
      ? ([['Dimensions', `${item.width} × ${item.height}`]] as [string, string][])
      : []),
    ...(item.mime ? ([['Format', item.mime]] as [string, string][]) : []),
    ...(item.ext ? ([['Extension', item.ext.toUpperCase()]] as [string, string][]) : []),
    ...(item.duration_ms
      ? ([['Duration', formatDuration(item.duration_ms)]] as [string, string][])
      : []),
    ...(item.date_taken ? ([['Taken', formatDate(item.date_taken)]] as [string, string][]) : []),
    ['Added', formatDate(item.date_added)],
    ['Folder', folderName ?? '…'],
  ];

  const exifList: [string, string][] = exif
    ? Object.entries(exif).map(([k, v]) => [k, exifDisplay(k, v)])
    : [];
  const extraList = extras ? Object.entries(extras) : [];

  const allText = [
    `# ${item.name}`,
    '',
    ...fileRows.map(([l, v]) => `${l}: ${v}`),
    ...(exifList.length ? ['', '[EXIF]', ...exifList.map(([l, v]) => `${l}: ${v}`)] : []),
    ...(extraList.length ? ['', '[Metadata]', ...extraList.map(([l, v]) => `${l}: ${v}`)] : []),
  ].join('\n');
  const motion = useSheetMotion(onClose);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={motion.close}>
      <Animated.View style={[styles.sheetBackdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} />
        <Animated.View style={[styles.sheet, motion.sheetStyle]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <Text numberOfLines={1} style={styles.sheetTitle}>
              {item.name}
            </Text>
            <Pressable style={styles.copyAllBtn} onPress={() => void copy('__all__', allText)}>
              <Ionicons
                name={copied === '__all__' ? 'checkmark' : 'copy-outline'}
                size={15}
                color={copied === '__all__' ? colors.ok : colors.accent}
              />
              <Text style={[styles.copyAllText, copied === '__all__' && { color: colors.ok }]}>
                {copied === '__all__' ? 'Copied' : 'Copy all'}
              </Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={{ gap: spacing.lg }}
            showsVerticalScrollIndicator={false}
          >
            <DetailSection title="File">
              {fileRows.map(([label, value]) => (
                <DetailRow
                  key={label}
                  id={`file:${label}`}
                  label={label}
                  value={value}
                  copied={copied}
                  onCopy={copy}
                />
              ))}
            </DetailSection>

            {exifList.length > 0 ? (
              <DetailSection title={`EXIF · ${exifList.length} fields`}>
                {exifList.map(([label, value]) => (
                  <DetailRow
                    key={label}
                    id={`exif:${label}`}
                    label={label}
                    value={value}
                    copied={copied}
                    onCopy={copy}
                  />
                ))}
              </DetailSection>
            ) : null}

            {extraList.length > 0 ? (
              <DetailSection title={`Metadata · ${extraList.length} fields`}>
                {extraList.map(([label, value]) => (
                  <DetailRow
                    key={label}
                    id={`meta:${label}`}
                    label={label}
                    value={String(value)}
                    copied={copied}
                    onCopy={copy}
                  />
                ))}
              </DetailSection>
            ) : null}

            {sidecar ? (
              <DetailSection title="Metadata file">
                <View style={styles.detailRow}>
                  <View style={styles.detailText}>
                    <Text style={styles.detailLabel}>{sidecar.name}</Text>
                    <Text style={styles.detailValue}>
                      {sidecar.path ? 'Saved with this item' : 'Not saved'} · {sidecar.text.length}{' '}
                      chars
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    style={styles.copyBtn}
                    onPress={() => void copy('__raw__', sidecar.text)}
                  >
                    <Ionicons
                      name={copied === '__raw__' ? 'checkmark' : 'copy-outline'}
                      size={16}
                      color={copied === '__raw__' ? colors.ok : colors.textMuted}
                    />
                  </Pressable>
                </View>
                <Pressable onPress={() => setRawOpen((o) => !o)} style={styles.rawToggle}>
                  <Ionicons
                    name={rawOpen ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={colors.textMuted}
                  />
                  <Text style={styles.rawToggleText}>
                    {rawOpen ? 'Hide raw file' : 'Show raw file'}
                  </Text>
                </Pressable>
                {rawOpen ? (
                  <View style={styles.sidecarBox}>
                    <Text selectable style={styles.sidecarText}>
                      {sidecar.text}
                    </Text>
                  </View>
                ) : null}
              </DetailSection>
            ) : null}

            {onRemoveEnhanced ? (
              <DetailSection title="Enhanced version">
                <View style={styles.detailRow}>
                  <View style={styles.detailText}>
                    <Text style={styles.detailLabel}>2× upscale</Text>
                    <Text style={styles.detailValue}>
                      Saved with this item — used by the viewer toggle, Share, and vault backup
                    </Text>
                  </View>
                  <Pressable hitSlop={8} style={styles.copyBtn} onPress={onRemoveEnhanced}>
                    <Ionicons name="trash-outline" size={16} color={colors.danger} />
                  </Pressable>
                </View>
              </DetailSection>
            ) : null}

            {onMove ? (
              <Pressable style={styles.sheetMoveBtn} onPress={onMove}>
                <Ionicons name="folder-open-outline" size={18} color={colors.accent} />
                <Text style={styles.sheetMoveText}>Move to folder</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.detailSection}>
      <Text style={styles.sectionLabel}>{title}</Text>
      <View style={styles.detailRows}>{children}</View>
    </View>
  );
}

function DetailRow({
  id,
  label,
  value,
  copied,
  onCopy,
}: {
  id: string;
  label: string;
  value: string;
  copied: string | null;
  onCopy: (id: string, value: string) => void;
}) {
  const done = copied === id;
  return (
    <View style={styles.detailRow}>
      <View style={styles.detailText}>
        <Text style={styles.detailLabel}>{label}</Text>
        <Text selectable style={styles.detailValue}>
          {value}
        </Text>
      </View>
      <Pressable hitSlop={8} style={styles.copyBtn} onPress={() => onCopy(id, value)}>
        <Ionicons
          name={done ? 'checkmark' : 'copy-outline'}
          size={16}
          color={done ? colors.ok : colors.textMuted}
        />
      </Pressable>
    </View>
  );
}

const styles = createThemedStyles({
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
  enhanceChipRow: {
    position: 'absolute',
    top: 100,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  enhanceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  enhanceChipAction: { borderWidth: 1 },
  enhanceChipText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  enhanceNoticeWrap: {
    position: 'absolute',
    bottom: 110,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  enhanceNoticeText: {
    color: colors.textMuted,
    fontSize: 12,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
    overflow: 'hidden',
  },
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
    height: '92%',
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: 4,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700', flex: 1 },
  copyAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  copyAllText: { color: colors.accent, fontSize: 12, fontWeight: '700' },
  sheetScroll: { flex: 1, marginTop: spacing.xs },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  detailSection: { gap: 8 },
  detailRows: { gap: spacing.md },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  detailText: { flex: 1, gap: 2 },
  detailLabel: { color: colors.textMuted, fontSize: 11, fontWeight: '600', letterSpacing: 0.3 },
  detailValue: { color: colors.text, fontSize: 14, lineHeight: 20 },
  copyBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  sidecarBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: 10,
    padding: spacing.md,
    maxHeight: 200,
  },
  sidecarText: { color: colors.text, fontSize: 12, lineHeight: 17 },
  rawToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  rawToggleText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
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
