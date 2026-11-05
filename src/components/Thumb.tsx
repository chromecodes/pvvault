import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { decryptBytes, getMasterKey } from '@/lib/crypto';
import { thumbCacheFile } from '@/lib/cache';
import { encryptedThumbFor } from '@/lib/vault';
import { formatDuration } from '@/lib/format';
import { colors } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';

/**
 * Displays a vault thumbnail. Decrypts the encrypted thumbnail into the
 * private cache dir on first display (deduped per item).
 */

const inflight = new Map<string, Promise<string | null>>();

async function ensureThumbDecrypted(item: VaultItem): Promise<string | null> {
  const cached = thumbCacheFile(item.id);
  if (cached.exists) return cached.uri;
  if (!item.thumb_path) return null;

  let p = inflight.get(item.id);
  if (!p) {
    p = (async () => {
      try {
        const enc = encryptedThumbFor(item);
        if (!enc || !enc.exists) return null;
        const key = await getMasterKey();
        const bytes = decryptBytes(await enc.bytes(), key);
        const out = thumbCacheFile(item.id);
        if (out.exists) out.delete();
        out.create();
        await out.write(bytes);
        return out.uri;
      } catch (e) {
        console.warn('thumb decrypt failed', e);
        return null;
      } finally {
        inflight.delete(item.id);
      }
    })();
    inflight.set(item.id, p);
  }
  return p;
}

interface ThumbProps {
  item: VaultItem;
  style?: object;
  radius?: number;
  showDuration?: boolean;
}

export function Thumb({ item, style, radius = 10, showDuration = true }: ThumbProps) {
  const [uri, setUri] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    ensureThumbDecrypted(item).then((u) => {
      if (alive) setUri(u);
    });
    return () => {
      alive = false;
    };
  }, [item]);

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
          transition={120}
          cachePolicy="memory"
          allowDownscaling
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
    </View>
  );
}

const styles = StyleSheet.create({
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
