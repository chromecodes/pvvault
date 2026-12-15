import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';
import { SettingsDetailScreen } from '@/components/settings/SettingsDetailScreen';
import { ChipRow, Divider, SettingField, SettingsGroup } from '@/components/settings/SettingsPrimitives';
import {
  clearCacheEntry,
  clearOtherCache,
  clearStoryCache,
  enforceCacheLimit,
  getCacheLimitBytes,
  getStorageUsage,
  setCacheLimitBytes,
  type StorageUsage,
} from '@/lib/storage-usage';
import { CACHE_LIMIT_OPTIONS, formatBytes } from '@/lib/storage-core';

export default function StorageSettingsScreen() {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [nextUsage, nextLimit] = await Promise.all([getStorageUsage(), getCacheLimitBytes()]);
    setUsage(nextUsage);
    setLimit(nextLimit);
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([getStorageUsage(), getCacheLimitBytes()]).then(([nextUsage, nextLimit]) => {
      if (!alive) return;
      setUsage(nextUsage);
      setLimit(nextLimit);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const confirmClear = (kind: 'story' | 'other') => {
    const isStory = kind === 'story';
    Alert.alert(
      isStory ? 'Clear story cache?' : 'Clear other cache?',
      isStory
        ? 'Encoded story videos will be deleted. Stories re-encode on next playback — your photos are not affected.'
        : 'App cache (image cache, temporary files) will be deleted. Images re-decode on next view — your photos are not affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear cache',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyAction(kind);
              try {
                if (isStory) await clearStoryCache();
                else await clearOtherCache();
                await reload();
              } finally {
                setBusyAction(null);
              }
            })();
          },
        },
      ],
    );
  };

  const confirmClearEntry = (entry: { name: string; label: string }) => {
    Alert.alert(
      `Clear ${entry.label}?`,
      'Only this cache entry will be deleted. It regenerates on demand — your photos are not affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear cache',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyAction(`entry:${entry.name}`);
              try {
                await clearCacheEntry(entry.name);
                await reload();
              } finally {
                setBusyAction(null);
              }
            })();
          },
        },
      ],
    );
  };

  const onLimitChange = (bytes: number) => {
    setLimit(bytes);
    void (async () => {
      await setCacheLimitBytes(bytes);
      await enforceCacheLimit();
      await reload();
    })();
  };

  const onRefresh = () => {
    void (async () => {
      setBusyAction('refresh');
      try {
        await reload();
      } finally {
        setBusyAction(null);
      }
    })();
  };

  const usedBytes = usage && usage.totalBytes > 0 ? Math.max(0, usage.totalBytes - usage.freeBytes) : 0;
  const usedRatio = usage && usage.totalBytes > 0 ? Math.min(1, usedBytes / usage.totalBytes) : 0;
  const managedCacheBytes = usage ? usage.storyCacheBytes + usage.otherCacheBytes : 0;

  return (
    <SettingsDetailScreen title="Storage" subtitle="Space, caches & cache limit" busy={!usage} busyLabel="Measuring storage…">
      <SettingsGroup title="Device space" icon="phone-portrait-outline">
        <ValueRow
          icon="pie-chart-outline"
          title="Free space"
          subtitle={usage && usage.totalBytes > 0 ? `of ${formatBytes(usage.totalBytes)} total` : 'Unavailable on this device'}
          value={usage ? formatBytes(usage.freeBytes) : '—'}
        />
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(usedRatio * 100)}%` }]} />
        </View>
        <Text style={styles.hint}>
          {usage && usage.totalBytes > 0
            ? `${formatBytes(usedBytes)} used by the device overall (apps, system and files).`
            : 'Free-space reporting is not available here.'}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Recalculate sizes"
          disabled={busyAction != null}
          onPress={onRefresh}
          style={({ pressed }) => [styles.refreshRow, pressed && styles.pressed]}
        >
          {busyAction === 'refresh' ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <Ionicons name="refresh-outline" size={17} color={colors.accent} />
          )}
          <Text style={styles.refreshText}>Recalculate sizes</Text>
        </Pressable>
      </SettingsGroup>

      <SettingsGroup title="Vault data" icon="folder-outline">
        <ValueRow
          icon="image-outline"
          title="Images"
          subtitle={`${usage?.imageCount.toLocaleString() ?? 0} photos`}
          value={formatBytes(usage?.imageBytes ?? 0)}
        />
        <Divider />
        <ValueRow
          icon="videocam-outline"
          title="Videos"
          subtitle={`${usage?.videoCount.toLocaleString() ?? 0} videos`}
          value={formatBytes(usage?.videoBytes ?? 0)}
        />
        <Divider />
        <ValueRow
          icon="color-wand-outline"
          title="Enhanced versions"
          subtitle={`${usage?.enhancedCount.toLocaleString() ?? 0} saved`}
          value={formatBytes(usage?.enhancedBytes ?? 0)}
        />
        <Divider />
        <ValueRow
          icon="grid-outline"
          title="Thumbnails"
          subtitle="Kept with the vault"
          value={formatBytes(usage?.thumbsBytes ?? 0)}
        />
      </SettingsGroup>

      <SettingsGroup title="Caches" icon="archive-outline">
        <ValueRow
          icon="play-circle-outline"
          title="Story cache"
          subtitle={`${usage?.storyCacheCount.toLocaleString() ?? 0} encoded videos · re-encodes on demand`}
          value={formatBytes(usage?.storyCacheBytes ?? 0)}
          action={
            <ClearButton
              label="Clear story cache"
              disabled={!usage || usage.storyCacheBytes <= 0 || busyAction != null}
              busy={busyAction === 'story'}
              onPress={() => confirmClear('story')}
            />
          }
        />
        <Divider />
        <ValueRow
          icon="cube-outline"
          title="Other cache"
          subtitle="Image cache, indexing & temporary files — each entry separate below"
          value={formatBytes(usage?.otherCacheBytes ?? 0)}
          action={
            <ClearButton
              label="Clear other cache"
              disabled={!usage || usage.otherCacheBytes <= 0 || busyAction != null}
              busy={busyAction === 'other'}
              onPress={() => confirmClear('other')}
            />
          }
        />
        {(usage?.otherCacheEntries ?? []).map((entry) => (
          <View key={entry.name}>
            <Divider />
            <ValueRow
              icon="folder-outline"
              title={entry.label}
              subtitle={entry.name === '__loose__' ? 'Loose temporary files' : entry.name}
              value={formatBytes(entry.bytes)}
              action={
                <ClearButton
                  label={`Clear ${entry.label}`}
                  disabled={busyAction != null}
                  busy={busyAction === `entry:${entry.name}`}
                  onPress={() => confirmClearEntry(entry)}
                />
              }
            />
          </View>
        ))}
        <Text style={styles.hint}>
          Managed caches currently use {formatBytes(managedCacheBytes)}. Clearing never touches your photos, videos or enhanced versions.
        </Text>
      </SettingsGroup>

      <SettingsGroup title="Cache limit" icon="speedometer-outline">
        <SettingField
          label="Managed cache limit"
          hint="Story videos + other cache combined. When the limit is exceeded, oldest cached files are removed first."
        >
          <ChipRow
            label="Managed cache limit"
            options={CACHE_LIMIT_OPTIONS.map((o) => ({ value: o.bytes, label: o.label }))}
            value={limit ?? 0}
            onChange={onLimitChange}
            compare={(a, b) => a === b}
          />
        </SettingField>
      </SettingsGroup>
    </SettingsDetailScreen>
  );
}

function ValueRow({
  icon,
  title,
  subtitle,
  value,
  action,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  value: string;
  action?: React.ReactNode;
}) {
  return (
    <View style={styles.valueRow}>
      <View style={styles.iconWrap}>
        <Ionicons name={icon} size={19} color={colors.accent} />
      </View>
      <View style={styles.valueBody}>
        <Text style={styles.valueTitle}>{title}</Text>
        <Text style={styles.valueSubtitle}>{subtitle}</Text>
      </View>
      <Text style={styles.valueText}>{value}</Text>
      {action}
    </View>
  );
}

function ClearButton({
  label,
  disabled,
  busy,
  onPress,
}: {
  label: string;
  disabled: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.clearButton, pressed && styles.pressed, (disabled || busy) && styles.disabled]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.danger} />
      ) : (
        <Ionicons name="trash-outline" size={16} color={colors.danger} />
      )}
      <Text style={styles.clearText}>{busy ? 'Clearing…' : 'Clear'}</Text>
    </Pressable>
  );
}

const styles = createThemedStyles({
  valueRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
  iconWrap: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentDim },
  valueBody: { flex: 1, gap: 2 },
  valueTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  valueSubtitle: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  valueText: { color: colors.text, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  hint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: colors.accent },
  refreshRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderRadius: radius.md },
  refreshText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  clearButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.danger,
    backgroundColor: colors.dangerDim,
  },
  clearText: { color: colors.danger, fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
});
