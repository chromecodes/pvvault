import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, Modal, StyleSheet, Text, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { Image as ExpoImage } from 'expo-image';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import PagerView from 'react-native-pager-view';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { deleteItemFiles, mediaFileFor } from '@/lib/vault';
import { deleteItemRows, setFavorite } from '@/lib/db';
import { useVaultStore } from '@/lib/store';
import { diag } from '@/lib/diag-log';
import { colors, radius, createThemedStyles } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';
import { enqueueItems } from '@/lib/upscale-queue';
import { useImageSettings, useVideoSettings } from '@/lib/media-settings';
import { useUpscale, type EnhanceEligibility } from '@/hooks/useUpscale';
import { buildViewerActions, buildViewerUtilityActions, type ViewerActionId } from '@/lib/viewer-actions';
import { ViewerChrome, ViewerStatusPill } from './viewer/ViewerChrome';
import { ViewerActionSheet } from './viewer/ViewerActionSheet';
import { ViewerInfoSheet } from './viewer/ViewerInfoSheet';
import { ViewerMediaPage } from './viewer/ViewerMediaPage';
import type { EnhanceScaleOption } from './viewer/ViewerEnhanceScaleDrawer';

interface ViewerProps {
  items: VaultItem[];
  index: number;
  onClose: () => void;
  onUseAsSource?: (item: VaultItem) => void;
  onMoveRequest?: (item: VaultItem) => void;
}

export function ViewerModal({ items, index, onClose, onUseAsSource, onMoveRequest }: ViewerProps) {
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(index);
  const [chrome, setChrome] = useState(true);
  const [showActions, setShowActions] = useState(false);
  const [utilityOpen, setUtilityOpen] = useState(false);
  const [enhanceDrawerOpen, setEnhanceDrawerOpen] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const bump = useVaultStore((s) => s.bump);
  useVaultStore((s) => s.appearanceVersion);
  const item = items[page];
  const isVideo = item?.type === 'video';
  const upscale = useUpscale();
  const enhanceEligibility: EnhanceEligibility | null =
    !isVideo && item ? upscale.eligibilityFor(item) : null;
  const isEnhancing = !!item && upscale.isBusy(item.id);
  const shownEnhancedUri = item ? upscale.enhancedUri(item.id) : null;

  // Favorite updates optimistically; the grid refreshes after the DB write.
  const [favOverrides, setFavOverrides] = useState<Record<string, boolean>>({});
  const isFav = item ? (favOverrides[item.id] ?? !!item.favorite) : false;
  const [showOriginal, setShowOriginal] = useState<Record<string, boolean>>({});
  const showingOriginal = item ? !!showOriginal[item.id] : false;

  const toggleChrome = useCallback(() => {
    if (chrome) {
      setUtilityOpen(false);
      setEnhanceDrawerOpen(false);
    }
    setChrome((visible) => !visible);
  }, [chrome]);
  const showChrome = useCallback(() => setChrome(true), []);

  // 1.4.0: chrome auto-hide is a setting — videos use the Video setting
  // (default 3s), images the Image setting (default Never, the 1.3.0
  // tap-to-toggle behaviour). Any tap brings chrome back.
  const videoSettings = useVideoSettings();
  const imageSettings = useImageSettings();
  const chromeAutoHideSec = isVideo ? videoSettings.controlsAutoHideSec : imageSettings.chromeAutoHideSec;
  useEffect(() => {
    if (!chrome || chromeAutoHideSec <= 0 || showActions || showInfo || utilityOpen || enhanceDrawerOpen) return;
    const t = setTimeout(() => setChrome(false), chromeAutoHideSec * 1000);
    return () => clearTimeout(t);
  }, [chrome, chromeAutoHideSec, showActions, showInfo, utilityOpen, enhanceDrawerOpen, page]);

  const toggleVersion = () => {
    if (!item) return;
    setShowOriginal((current) => ({ ...current, [item.id]: !showingOriginal }));
  };
  // Warm the image cache for the previous/next pages so paging shows them
  // already decoded instead of on a blank flash. Each neighbour uses the
  // same original/enhanced choice the pager would render for it.
  const lastPrefetchKey = useRef('');
  useEffect(() => {
    const uris: string[] = [];
    const offsets = imageSettings.neighbourPreload === 0 ? [] : imageSettings.neighbourPreload === 2 ? [-2, -1, 1, 2] : [-1, 1];
    for (const offset of offsets) {
      const neighbourIndex = page + offset;
      const neighbour = items[neighbourIndex];
      if (!neighbour || neighbour.type === 'video') continue;
      uris.push(
        showOriginal[neighbour.id]
          ? mediaFileFor(neighbour).uri
          : (upscale.enhancedUri(neighbour.id) ?? mediaFileFor(neighbour).uri),
      );
    }
    const key = uris.join('|');
    if (!key || key === lastPrefetchKey.current) return;
    lastPrefetchKey.current = key;
    ExpoImage.prefetch(uris).catch(() => undefined);
  }, [page, items, showOriginal, upscale, imageSettings.neighbourPreload]);

  const toggleFavorite = () => {
    if (!item) return;
    const next = !isFav;
    setFavOverrides((current) => ({ ...current, [item.id]: next }));
    void setFavorite(item.id, next)
      .then(() => bump())
      .catch(() => setFavOverrides((current) => ({ ...current, [item.id]: !next })));
  };

  // Close only the topmost overlay. Never let one back press close a sheet and
  // also pop the navigation screen underneath the native viewer modal.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showInfo) {
        setShowInfo(false);
      } else if (showActions) {
        setShowActions(false);
      } else if (enhanceDrawerOpen) {
        setEnhanceDrawerOpen(false);
      } else if (utilityOpen) {
        setUtilityOpen(false);
      } else {
        diag.info('viewer', 'back consumed by viewer');
        onClose();
      }
      return true;
    });
    return () => subscription.remove();
  }, [onClose, showActions, showInfo, utilityOpen, enhanceDrawerOpen]);

  useEffect(() => {
    diag.info('viewer', 'open', { index, items: items.length });
    return () => diag.info('viewer', 'close');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- log once per open with open-time values
  }, []);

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
  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.value }] }));
  const bgStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }));

  const onShare = () => {
    if (!item) return;
    void (async () => {
      try {
        if (!(await Sharing.isAvailableAsync())) return;
        const enhancedUri = showingOriginal ? null : upscale.enhancedUri(item.id);
        const uri = enhancedUri ?? mediaFileFor(item).uri;
        const mimeType = enhancedUri ? 'image/jpeg' : item.mime || 'image/jpeg';
        await Sharing.shareAsync(uri, { mimeType, dialogTitle: 'Share media' });
      } catch {
        // User dismissed the system share sheet.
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

  const actions = useMemo(() => {
    if (!item) return [];
    return buildViewerActions({
      isVideo: !!isVideo,
      isFavorite: isFav,
      canUseAsSource: !!onUseAsSource,
      canMove: !!onMoveRequest,
      enhanceEligibility,
      isEnhancing,
      hasEnhanced: !!shownEnhancedUri,
      showingOriginal,
    });
  }, [item, isVideo, isFav, onUseAsSource, onMoveRequest, enhanceEligibility, isEnhancing, shownEnhancedUri, showingOriginal]);

  const utilityActions = useMemo(
    () => buildViewerUtilityActions({
      isVideo: !!isVideo,
      isFavorite: isFav,
      canUseAsSource: !!onUseAsSource,
      canMove: !!onMoveRequest,
      enhanceEligibility,
      isEnhancing,
      hasEnhanced: !!shownEnhancedUri,
      enhancedScale: item ? upscale.displayedScale(item.id) : null,
      showingOriginal,
    }),
    [isVideo, isFav, onUseAsSource, onMoveRequest, enhanceEligibility, isEnhancing, shownEnhancedUri, showingOriginal, item, upscale]
  );

  const enhanceOptions = useMemo<EnhanceScaleOption[]>(() => {
    if (!item || isVideo) return [];
    return [2, 4].map((scale) => {
      const busyThis = upscale.isBusy(item.id) && upscale.busyScale === scale;
      const anyBusy = upscale.isBusy(item.id);
      const saved = upscale.hasScale(item.id, scale);
      const showing = saved && upscale.displayedScale(item.id) === scale && !showingOriginal;
      if (busyThis) {
        return {
          scale,
          state: 'enhancing' as const,
          subtitle: upscale.progress ? `Tile ${upscale.progress.tile}/${upscale.progress.tiles}` : 'Enhancing…',
        };
      }
      if (anyBusy) return { scale, state: 'enhancing' as const, subtitle: 'Enhancing…' };
      if (showing) return { scale, state: 'showing' as const, subtitle: 'Showing' };
      if (saved) return { scale, state: 'saved' as const, subtitle: 'Saved — tap to view' };
      const elig = upscale.eligibilityFor(item, scale);
      if (elig === 'too-large') return { scale, state: 'too-large' as const, subtitle: 'Over size budget' };
      if (elig !== 'ready') {
        return { scale, state: 'unavailable' as const, subtitle: elig === 'checking' ? 'Checking…' : 'Unavailable' };
      }
      return { scale, state: 'enhance' as const, subtitle: scale === 4 ? 'Larger · slower' : 'Standard' };
    });
  }, [item, isVideo, showingOriginal, upscale]);

  const onEnhanceScale = (scale: number) => {
    if (!item) return;
    setEnhanceDrawerOpen(false);
    if (upscale.hasScale(item.id, scale)) {
      upscale.selectScale(item.id, scale);
      setShowOriginal((m) => (m[item.id] ? { ...m, [item.id]: false } : m));
    } else {
      void upscale.run(item, scale);
    }
  };

  const onAction = (id: ViewerActionId) => {
    if (!item) return;
    setShowActions(false);
    switch (id) {
      case 'favorite': toggleFavorite(); break;
      case 'share': onShare(); break;
      case 'info': setShowInfo(true); break;
      case 'similar': onUseAsSource?.(item); break;
      case 'enhance': setEnhanceDrawerOpen((open) => !open); break;
      case 'queue':
        void enqueueItems([item]).then((report) => {
          if (report.queued > 0) upscale.cancel();
        });
        break;
      case 'toggle-version': toggleVersion(); break;
      case 'move': onMoveRequest?.(item); break;
      case 'delete': onDelete(); break;
    }
  };

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      {/* Android modals are separate native windows. Keep RNGH's root as the
        * direct child so pinch/pan/tap gestures attach (1.2.6 regression fix). */}
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, bgStyle]} />
        {isVideo && item ? (
          // A disabled Android PagerView still intercepts the touch path to
          // RN buttons (including chrome above it). Videos already own their
          // horizontal scrub gesture, so mount only the active page directly.
          <Animated.View key={item.id} style={[styles.pageWrap, pageStyle]}>
            <ViewerMediaPage
              item={item}
              shouldLoad
              isActive
              displayUriOverride={showOriginal[item.id] ? null : upscale.enhancedUri(item.id)}
              chromeVisible={chrome}
              onToggleChrome={toggleChrome}
              onShowChrome={showChrome}
              onTap={toggleChrome}
              onDismissDrag={onDismissDrag}
              onDismissEnd={onDismissEnd}
              onDeleteRequest={onDelete}
            />
          </Animated.View>
        ) : (
          <PagerView
            style={styles.pager}
            initialPage={index}
            pageMargin={10}
            onPageSelected={(event) => {
              setPage(event.nativeEvent.position);
              setShowActions(false);
              setUtilityOpen(false);
              setEnhanceDrawerOpen(false);
            }}
          >
            {items.map((vaultItem, itemIndex) => {
              const near = Math.abs(itemIndex - page) <= 2;
              // Far pages remain inert plain views: no per-item animated style or
              // media allocation for large vaults (1.2.2 memory fix).
              if (!near) return <View key={vaultItem.id} style={styles.pageWrap} />;
              return (
                <Animated.View key={vaultItem.id} style={[styles.pageWrap, pageStyle]}>
                  <ViewerMediaPage
                    item={vaultItem}
                    shouldLoad={Math.abs(itemIndex - page) <= 1}
                    isActive={itemIndex === page}
                    displayUriOverride={showOriginal[vaultItem.id] ? null : upscale.enhancedUri(vaultItem.id)}
                    chromeVisible={chrome}
                    onToggleChrome={toggleChrome}
                    onShowChrome={showChrome}
                    onTap={toggleChrome}
                    onDismissDrag={onDismissDrag}
                    onDismissEnd={onDismissEnd}
                    onDeleteRequest={vaultItem.id === item?.id ? onDelete : undefined}
                  />
                </Animated.View>
              );
            })}
          </PagerView>
        )}

        {item && !isVideo ? (
          <ViewerStatusPill
            enhancing={isEnhancing}
            progress={`Enhancing · tile ${upscale.progress?.tile ?? 0}/${upscale.progress?.tiles ?? '…'}`}
            hasEnhanced={!!shownEnhancedUri}
            enhancedScale={item ? upscale.displayedScale(item.id) : null}
            showingOriginal={showingOriginal}
            hidden={utilityOpen}
            onToggleVersion={toggleVersion}
          />
        ) : null}

        {upscale.notice ? (
          <View style={[styles.noticeWrap, { bottom: Math.max(insets.bottom, 16) + 122 }]} pointerEvents="none">
            <Text style={styles.noticeText}>{upscale.notice}</Text>
          </View>
        ) : null}

        <ViewerChrome
          visible={chrome}
          position={page + 1}
          total={items.length}
          isFavorite={isFav}
          utilityOpen={utilityOpen}
          utilityActions={utilityActions}
          enhanceDrawerOpen={enhanceDrawerOpen}
          enhanceOptions={enhanceOptions}
          onEnhanceScale={onEnhanceScale}
          onCloseEnhanceDrawer={() => setEnhanceDrawerOpen(false)}
          showUtility={!isVideo}
          isVideo={!!isVideo}
          onClose={onClose}
          onFavorite={toggleFavorite}
          onShare={onShare}
          onMenu={() => setShowActions(true)}
          onInfo={() => setShowInfo(true)}
          onToggleUtility={() => setUtilityOpen((open) => !open)}
          onUtilityAction={(id) => {
            setUtilityOpen(false);
            onAction(id);
          }}
        />

        {showActions && item ? (
          <ViewerActionSheet
            item={item}
            position={page + 1}
            total={items.length}
            actions={actions}
            onClose={() => setShowActions(false)}
            onAction={onAction}
          />
        ) : null}

        {showInfo && item ? (
          <ViewerInfoSheet
            item={item}
            onClose={() => setShowInfo(false)}
            onRemoveEnhanced={
              !isVideo && upscale.hasEnhanced(item.id)
                ? () => {
                    upscale.revert(item.id);
                    setShowOriginal((current) => ({ ...current, [item.id]: false }));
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
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = createThemedStyles({
  root: { flex: 1, backgroundColor: '#000' },
  backdrop: { backgroundColor: '#000' },
  pager: { flex: 1 },
  pageWrap: { flex: 1 },
  noticeWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  noticeText: {
    color: colors.textMuted,
    fontSize: 12,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    overflow: 'hidden',
  },
});
