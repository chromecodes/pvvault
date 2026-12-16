import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { mediaFileFor } from '@/lib/vault';
import { colors } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';
import { ZoomableImage } from '../ZoomableImage';
import { VideoPlayer } from '../VideoPlayer';
import { useImageSettings } from '@/lib/media-settings';

interface MediaPageProps {
  item: VaultItem;
  shouldLoad: boolean;
  isActive: boolean;
  displayUriOverride?: string | null;
  onTap?: () => void;
  /** Shared viewer-chrome visibility (video players auto-hide with it). */
  chromeVisible?: boolean;
  onToggleChrome?: () => void;
  onShowChrome?: () => void;
  onDismissDrag?: (dy: number) => void;
  onDismissEnd?: (dy: number, vy: number) => void;
  /** 1.4 playback error-state action (passed through to VideoPlayer). */
  onDeleteRequest?: () => void;
}

export function ViewerMediaPage(props: MediaPageProps) {
  if (props.item.type === 'video') {
    if (!props.shouldLoad) return <View style={styles.center} />;
    return (
      <VideoPlayer
        item={props.item}
        isActive={props.isActive}
        chromeVisible={props.chromeVisible ?? true}
        onToggleChrome={props.onToggleChrome}
        onShowChrome={props.onShowChrome}
        onDeleteRequest={props.onDeleteRequest}
      />
    );
  }
  return <ImagePage {...props} />;
}

function ImagePage({
  item,
  shouldLoad,
  displayUriOverride,
  onTap,
  onDismissDrag,
  onDismissEnd,
}: MediaPageProps) {
  const imageSettings = useImageSettings();
  const file = mediaFileFor(item);
  if (!shouldLoad) return <View style={styles.center} />;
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
      maxZoom={imageSettings.maxPinchZoom}
      contentFit={imageSettings.defaultFit}
      style={StyleSheet.absoluteFill}
      onTap={onTap}
      onDismissDrag={onDismissDrag}
      onDismissEnd={onDismissEnd}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  hintText: { color: colors.textMuted, fontSize: 13 },
});
