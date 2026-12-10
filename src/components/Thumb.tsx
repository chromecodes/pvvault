import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { thumbFileFor } from '@/lib/vault';
import { formatDuration } from '@/lib/format';
import { colors, createThemedStyles} from '@/lib/theme';
import type { VaultItem } from '@/lib/types';

/**
 * Displays a vault thumbnail. Files live as plain originals in the app's
 * private storage — displayed directly, no decrypt step.
 */
export function Thumb({ item, style, radius = 10, showDuration = true }: ThumbProps) {
  const thumb = thumbFileFor(item);
  const uri = thumb && thumb.exists ? thumb.uri : null;

  return (
    <View
      style={[
        { backgroundColor: colors.surfaceElevated, borderRadius: radius, overflow: 'hidden' },
        style,
      ]}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={100}
          cachePolicy="memory"
          recyclingKey={item.id}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.placeholder]}>
          <Ionicons
            name={item.type === 'video' ? 'videocam-outline' : 'image-outline'}
            size={22}
            color={colors.textMuted}
          />
        </View>
      )}
      {item.type === 'video' && uri && showDuration && item.duration_ms ? (
        <View style={styles.durationBadge}>
          <Text style={styles.durationText}>{formatDuration(item.duration_ms)}</Text>
        </View>
      ) : null}
      {item.favorite ? (
        <View style={styles.favBadge} pointerEvents="none">
          <Ionicons name="heart" size={11} color="#fff" />
        </View>
      ) : null}
    </View>
  );
}

interface ThumbProps {
  item: VaultItem;
  style?: object;
  radius?: number;
  showDuration?: boolean;
}

const styles = createThemedStyles({
  favBadge: {
    position: 'absolute',
    left: 4,
    top: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  durationBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  durationText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '600',
  },
});
