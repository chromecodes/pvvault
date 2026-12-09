import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { goBack } from '@/lib/nav';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from '@/components/Thumb';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { MotionItem } from '@/components/motion';
import { ViewerModal } from '@/components/ViewerModal';
import { GridSkeleton } from '@/components/Skeleton';
import { deleteItemFiles } from '@/lib/vault';
import { deleteItemRows, getDuplicateGroups } from '@/lib/db';
import { useVaultStore } from '@/lib/store';
import { formatBytes } from '@/lib/format';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';
import type { DuplicateGroup, VaultItem } from '@/lib/types';

/**
 * Identical images (same content hash) grouped together. Pick which copy to
 * keep, then delete the rest — per group or across every group.
 */
export default function DuplicatesScreen() {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const bump = useVaultStore((s) => s.bump);
  useVaultStore((s) => s.appearanceVersion);
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [keepers, setKeepers] = useState<Record<string, string>>({});
  const [viewer, setViewer] = useState<{ items: VaultItem[]; index: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const g = await getDuplicateGroups('image');
    setGroups(g);
    setKeepers((prev) => {
      const next: Record<string, string> = {};
      for (const grp of g) {
        const prior = prev[grp.hash];
        next[grp.hash] = prior && grp.items.some((i) => i.id === prior) ? prior : grp.items[0].id;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let alive = true;
    // Defer so the async load never setStates synchronously inside the effect.
    const t = setTimeout(() => {
      if (alive) void load();
    }, 0);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [load, dataVersion]);

  const redundant = groups?.reduce((n, g) => n + g.items.length - 1, 0) ?? 0;
  const reclaim =
    groups?.reduce(
      (bytes, g) =>
        bytes + g.items.filter((i) => i.id !== keepers[g.hash]).reduce((s, i) => s + i.size, 0),
      0
    ) ?? 0;

  const remove = async (items: VaultItem[]) => {
    if (items.length === 0) return;
    await deleteItemRows(items.map((i) => i.id));
    await deleteItemFiles(items);
  };

  const runDelete = (victims: VaultItem[], message: string) => {
    if (victims.length === 0) return;
    Alert.alert(`Delete ${victims.length} item${victims.length > 1 ? 's' : ''}?`, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy(true);
            try {
              await remove(victims);
              bump();
              await load();
            } finally {
              setBusy(false);
            }
          })();
        },
      },
    ]);
  };

  const deleteOthers = (group: DuplicateGroup) => {
    const keep = keepers[group.hash];
    const victims = group.items.filter((i) => i.id !== keep);
    runDelete(victims, 'The copy marked “keep” stays in your vault.');
  };

  const deleteWholeGroup = (group: DuplicateGroup) => {
    runDelete(group.items, 'All copies in this group will be removed.');
  };

  const deleteAllButOne = () => {
    if (!groups) return;
    const victims = groups.flatMap((g) => g.items.filter((i) => i.id !== keepers[g.hash]));
    runDelete(victims, 'One copy of each duplicate set is kept.');
  };

  const subtitle = groups
    ? `${groups.length} group${groups.length === 1 ? '' : 's'} · ${redundant} extra cop${
        redundant === 1 ? 'y' : 'ies'
      } · ${formatBytes(reclaim)} reclaimable`
    : 'Scanning…';

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Duplicates"
        subtitle={subtitle}
        onBack={() => goBack('/')}
        actions={
          redundant > 0 ? (
            <HeaderIconButton
              icon="trash-outline"
              color={colors.danger}
              onPress={deleteAllButOne}
              round
            />
          ) : undefined
        }
      />

      {busy ? (
        <View style={styles.busy}>
          <GridSkeleton columns={2} count={4} />
        </View>
      ) : groups === null ? (
        <GridSkeleton columns={2} count={6} />
      ) : groups.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Ionicons name="checkmark-done" size={40} color={colors.ok} />
          </View>
          <Text style={styles.emptyTitle}>No duplicates</Text>
          <Text style={styles.emptyText}>
            Every image in your vault is unique. New imports are checked automatically.
          </Text>
        </View>
      ) : (
        <FlashList
          data={groups}
          keyExtractor={(g) => g.hash}
          renderItem={({ item, index }) => (
            <MotionItem index={index}>
            <GroupCard
              group={item}
              keeperId={keepers[item.hash]}
              onKeep={(id) => setKeepers((k) => ({ ...k, [item.hash]: id }))}
              onOpen={(index) => setViewer({ items: item.items, index })}
              onDeleteOthers={() => deleteOthers(item)}
              onDeleteAll={() => deleteWholeGroup(item)}
            />
            </MotionItem>
          )}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      )}

      {viewer ? (
        <ViewerModal
          items={viewer.items}
          index={viewer.index}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </View>
  );
}

function GroupCard({
  group,
  keeperId,
  onKeep,
  onOpen,
  onDeleteOthers,
  onDeleteAll,
}: {
  group: DuplicateGroup;
  keeperId: string;
  onKeep: (id: string) => void;
  onOpen: (index: number) => void;
  onDeleteOthers: () => void;
  onDeleteAll: () => void;
}) {
  const others = group.items.length - 1;
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <View style={styles.cardTitleWrap}>
          <Text style={styles.cardTitle}>
            {group.items.length} identical image{group.items.length === 1 ? '' : 's'}
          </Text>
          <Text style={styles.cardSub}>
            {formatBytes(group.items[0].size)} each · {formatBytes(group.items[0].size * others)}{' '}
            reclaimable
          </Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.thumbs}
      >
        {group.items.map((item, index) => {
          const keep = item.id === keeperId;
          return (
            <Pressable
              key={item.id}
              style={styles.thumbWrap}
              onPress={() => onKeep(item.id)}
              onLongPress={() => onOpen(index)}
            >
              <Thumb
                item={item}
                style={[styles.thumb, keep && styles.thumbKeep]}
                radius={10}
                showDuration={false}
              />
              {keep ? (
                <View style={styles.keepBadge}>
                  <Ionicons name="checkmark" size={12} color="#fff" />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <Text style={styles.hint}>Tap to keep · hold to inspect</Text>

      <View style={styles.actions}>
        <Pressable
          style={[styles.action, others === 0 && styles.actionDisabled]}
          onPress={onDeleteOthers}
          disabled={others === 0}
        >
          <Ionicons name="trash-outline" size={15} color={colors.danger} />
          <Text style={styles.actionText}>
            Delete {others} duplicate{others === 1 ? '' : 's'}
          </Text>
        </Pressable>
        <Pressable style={[styles.action, styles.actionGhost]} onPress={onDeleteAll}>
          <Text style={styles.actionGhostText}>Delete all</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  busy: { flex: 1 },
  listContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center' },
  cardTitleWrap: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  cardSub: { color: colors.textMuted, fontSize: 12 },
  thumbs: { gap: spacing.sm, paddingVertical: spacing.xs },
  thumbWrap: { position: 'relative' },
  thumb: { width: 96, height: 96, borderRadius: radius.md },
  thumbKeep: { borderWidth: 3, borderColor: colors.ok },
  keepBadge: {
    position: 'absolute',
    left: 6,
    top: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.ok,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { color: colors.textFaint, fontSize: 11 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.dangerDim,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  actionDisabled: { opacity: 0.4 },
  actionText: { color: colors.danger, fontSize: 13, fontWeight: '700' },
  actionGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.line },
  actionGhostText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 40 },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(74,222,128,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
