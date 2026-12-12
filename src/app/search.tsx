import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Thumb } from '@/components/Thumb';
import { GridSkeleton } from '@/components/Skeleton';
import { ScreenHeader, HeaderIconButton } from '@/components/ScreenHeader';
import { ViewerModal } from '@/components/ViewerModal';
import { searchIndexReady, searchItems } from '@/lib/db';
import { diag, diagSpan } from '@/lib/diag-log';
import { isEmptyQuery, parseSearch } from '@/lib/search-grammar';
import { buildFilterChips, chipKeyForToken, type FilterChip } from '@/lib/search-chips';
import { addRecentSearch, clearRecentSearches, getRecentSearches } from '@/lib/recent-searches';
import {
  addSavedFilter,
  getSavedFilters,
  removeSavedFilter,
  type SavedFilter,
} from '@/lib/saved-filters';
import { goBack } from '@/lib/nav';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';
import type { MediaType, VaultItem } from '@/lib/types';

const PAGE_SIZE = 120;
const DEBOUNCE_MS = 200;
const RECENT_MAX = 10;

export default function SearchScreen() {
  const params = useLocalSearchParams<{ type?: string }>();
  const scope: MediaType | null =
    params.type === 'image' || params.type === 'video' ? params.type : null;

  const [raw, setRaw] = useState('');
  const [rows, setRows] = useState<VaultItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [dbError, setDbError] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  // When non-null: the raw query awaiting a name in the save-filter modal.
  const [saveModalFor, setSaveModalFor] = useState<string | null>(null);
  const [saveName, setSaveName] = useState('');

  // One in-flight query: every run carries a generation; stale completions are
  // dropped before they touch state (PLAN.md device-safety: coalesce stale).
  const genRef = useRef(0);
  const cursorRef = useRef<{ value: string | number; id: string } | null>(null);
  const endReachedRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const ftsRef = useRef<boolean | null>(null);
  const rawRef = useRef('');

  useEffect(() => {
    rawRef.current = raw;
  }, [raw]);

  const { width: winWidth } = useWindowDimensions();
  const numColumns = Math.max(2, Math.floor((winWidth - 8) / 110));

  const runSearch = useCallback(async (isAppend: boolean) => {
    const gen = ++genRef.current;
    const qRaw = rawRef.current;
    const q = parseSearch(qRaw);
    if (isEmptyQuery(q)) {
      setRows(null);
      setDbError(false);
      setLoading(false);
      setLoadingMore(false);
      cursorRef.current = null;
      endReachedRef.current = false;
      return;
    }
    if (isAppend) setLoadingMore(true);
    else setLoading(true);
    try {
      if (ftsRef.current === null) {
        // Ready = FTS5 present AND its historical backfill complete; db.ts
        // re-checks internally, this keeps the diag spans honest.
        ftsRef.current = await searchIndexReady();
      }
      const fts = ftsRef.current;
      const page = await diagSpan(
        'search-query',
        isAppend ? 'next page' : `'${qRaw.slice(0, 60)}'`,
        { fts, scope: scope ?? 'all' },
        () =>
          searchItems(q, fts, {
            type: scope ?? undefined,
            cursor: isAppend ? cursorRef.current : null,
            limit: PAGE_SIZE,
          })
      );
      if (gen !== genRef.current) return;
      if (isAppend) {
        setRows((prev) => {
          const base = prev ?? [];
          const seen = new Set(base.map((r) => r.id));
          return [...base, ...page.items.filter((r) => !seen.has(r.id))];
        });
        setLoadingMore(false);
      } else {
        setRows(page.items);
        setLoading(false);
        setDbError(false);
      }
      cursorRef.current = page.nextCursor;
      endReachedRef.current = page.nextCursor === null;
    } catch (e) {
      if (gen !== genRef.current) return;
      // Fail closed: empty result + diag warning, never a crash.
      diag.warn('search-query', `search failed: ${String(e)}`, { raw: qRaw.slice(0, 80) });
      if (isAppend) {
        setLoadingMore(false);
        endReachedRef.current = true;
      } else {
        setRows([]);
        setLoading(false);
        setDbError(true);
      }
    }
  }, [scope]);

  const runSearchRef = useRef(runSearch);
  useEffect(() => {
    runSearchRef.current = runSearch;
  }, [runSearch]);

  // Search-as-you-type: 200 ms debounce; clearing the box resets to the
  // recent-searches view through the same path (never inside the effect body).
  useEffect(() => {
    const t = setTimeout(() => {
      if (rawRef.current.trim() === '') {
        genRef.current += 1;
        setRows(null);
        setLoading(false);
        setLoadingMore(false);
        setDbError(false);
        cursorRef.current = null;
        endReachedRef.current = false;
        return;
      }
      void runSearchRef.current(false);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [raw]);

  const onEndReached = useCallback(() => {
    if (loadingMoreRef.current || endReachedRef.current || cursorRef.current === null) return;
    loadingMoreRef.current = true;
    void runSearchRef.current(true).finally(() => {
      loadingMoreRef.current = false;
    });
  }, []);

  useEffect(() => {
    let alive = true;
    void getRecentSearches().then((list) => {
      if (alive) setRecent(list);
    });
    void getSavedFilters().then((list) => {
      if (alive) setSaved(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const commitQuery = useCallback((q: string) => {
    const trimmed = q.trim();
    if (trimmed === '') return;
    Keyboard.dismiss();
    void addRecentSearch(trimmed).catch(() => {});
    setRecent((prev) => [trimmed, ...prev.filter((s) => s !== trimmed)].slice(0, RECENT_MAX));
  }, []);

  const parsed = useMemo(() => parseSearch(raw), [raw]);
  const chips = useMemo(() => buildFilterChips(parsed), [parsed]);
  const hasTypedText = parsed.text.length > 0;

  const removeChip = useCallback((chip: FilterChip) => {
    const next = rawRef.current
      .split(/\s+/)
      .filter(Boolean)
      .filter((tok) => chipKeyForToken(tok) !== chip.key);
    setRaw(next.join(' '));
  }, []);

  const clearFilters = useCallback(() => {
    const next = rawRef.current
      .split(/\s+/)
      .filter(Boolean)
      .filter((tok) => chipKeyForToken(tok) !== null);
    setRaw(next.join(' '));
  }, []);

  const clearRecent = useCallback(() => {
    void clearRecentSearches().catch(() => {});
    setRecent([]);
  }, []);

  const submitSaveFilter = useCallback(() => {
    const query = saveModalFor;
    const name = saveName.trim();
    setSaveModalFor(null);
    setSaveName('');
    if (!query || name === '') return;
    void addSavedFilter(name, query)
      .then((list) => setSaved(list))
      .catch(() => {});
  }, [saveModalFor, saveName]);

  const deleteSavedFilter = useCallback((name: string) => {
    void removeSavedFilter(name)
      .then((list) => setSaved(list))
      .catch(() => {});
  }, []);

  // Back: dismiss the keyboard first so the back gesture closes the screen in
  // two clean steps (keyboard, then screen) instead of one jarring pop.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  const header = useMemo(() => {
    if (rows === null || (chips.length === 0 && rows.length === 0)) return null;
    return (
      <View style={styles.resultsHeader}>
        <View style={styles.resultsRow}>
          <Text style={styles.resultsCount}>
            {rows.length} match{rows.length === 1 ? '' : 'es'}
            {hasTypedText ? ` for '${raw.trim()}'` : ''}
          </Text>
          {raw.trim() !== '' ? (
            <Pressable
              hitSlop={8}
              style={styles.saveBtn}
              onPress={() => {
                setSaveName(raw.trim());
                setSaveModalFor(raw.trim());
              }}
            >
              <Ionicons name="bookmark-outline" size={17} color={colors.accent} />
              <Text style={styles.saveBtnText}>Save</Text>
            </Pressable>
          ) : null}
        </View>
        {chips.length > 0 ? (
          <View style={styles.chipRow}>
            {chips.map((chip) => (
              <Pressable key={chip.key} style={styles.chip} onPress={() => removeChip(chip)}>
                <Text style={styles.chipText}>{chip.label}</Text>
                <Ionicons name="close-circle" size={15} color={colors.textMuted} />
              </Pressable>
            ))}
            <Pressable style={styles.chipClear} onPress={clearFilters}>
              <Text style={styles.chipClearText}>Clear all</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }, [rows, chips, hasTypedText, raw, removeChip, clearFilters]);

  const renderItem = useCallback(
    ({ item }: { item: VaultItem }) => (
      <Pressable
        onPress={() => {
          Keyboard.dismiss();
          const idx = rows?.findIndex((r) => r.id === item.id) ?? -1;
          if (idx >= 0) setViewerIndex(idx);
        }}
        style={({ pressed }) => [styles.cell, pressed && { opacity: 0.8 }]}
      >
        <Thumb item={item} style={styles.cellThumb} showDuration={false} />
        {item.type === 'video' ? (
          <View style={styles.playBadge}>
            <Ionicons name="play" size={12} color="#fff" />
          </View>
        ) : null}
      </Pressable>
    ),
    [rows]
  );

  const scopeLabel = scope === 'image' ? 'Images' : scope === 'video' ? 'Videos' : 'Everything';

  const showResults = rows !== null && !dbError;
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Search"
        subtitle={scope ? `${scopeLabel} only` : scopeLabel}
        onBack={() => goBack('/')}
        actions={
          raw.length > 0 ? (
            <HeaderIconButton icon="close-circle" onPress={() => setRaw('')} round />
          ) : null
        }
      />
      <View style={styles.inputWrap}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          style={styles.input}
          placeholder={`Search ${scopeLabel.toLowerCase()}`}
          placeholderTextColor={colors.textFaint}
          value={raw}
          onChangeText={setRaw}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => commitQuery(raw)}
          blurOnSubmit={false}
        />
        {raw.length > 0 ? (
          <Pressable hitSlop={8} onPress={() => setRaw('')}>
            <Ionicons name="close" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {showResults ? (
        <FlashList
          data={rows ?? []}
          numColumns={numColumns}
          renderItem={renderItem}
          keyExtractor={(i) => i.id}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={header}
          ListEmptyComponent={
            loading ? null : (
              <View style={styles.empty}>
                <Ionicons name="search-outline" size={40} color={colors.textMuted} />
                <Text style={styles.emptyTitle}>No matches</Text>
                <Text style={styles.emptyText}>
                  {'No matches for \''}
                  {raw.trim()}
                  {'\' — check spelling or clear filters'}
                </Text>
              </View>
            )
          }
          ListFooterComponent={
            loadingMore ? <GridSkeleton columns={numColumns} count={6} /> : null
          }
          onEndReached={onEndReached}
          onEndReachedThreshold={0.4}
        />
      ) : (
        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
          {dbError ? (
            <View style={styles.empty}>
              <Ionicons name="cloud-offline-outline" size={40} color={colors.danger} />
              <Text style={styles.emptyTitle}>Search failed</Text>
              <Text style={styles.emptyText}>
                The vault database returned an error. Results are unavailable for this query; try again.
              </Text>
              <Pressable style={styles.retryBtn} onPress={() => void runSearchRef.current(false)}>
                <Text style={styles.retryBtnText}>Try again</Text>
              </Pressable>
            </View>
          ) : recent.length > 0 ? (
            <View style={styles.recentWrap}>
              <View style={styles.recentHead}>
                <Text style={styles.recentTitle}>Recent</Text>
                <Pressable hitSlop={6} onPress={clearRecent}>
                  <Text style={styles.recentClear}>Clear</Text>
                </Pressable>
              </View>
              {recent.map((s) => (
                <Pressable
                  key={s}
                  style={styles.recentRow}
                  onPress={() => {
                    setRaw(s);
                    commitQuery(s);
                  }}
                >
                  <Ionicons name="time-outline" size={16} color={colors.textMuted} />
                  <Text numberOfLines={1} style={styles.recentText}>
                    {s}
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={colors.textFaint} />
                </Pressable>
              ))}
            </View>
          ) : (
            <View style={styles.empty}>
              <Ionicons name="search-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>Search your vault</Text>
              <Text style={styles.emptyText}>
                {'Start typing to search your vault — filenames, folders, favorites, size, dates and metadata (EXIF / sidecars).\n\nTry \'beach\', \'type:video\', \'fav:true\', \'>10mb\', \'>12mp\', \'camera:pixel\' or \'after:2025-06\'.'}
              </Text>
            </View>
          )}
          {saved.length > 0 ? (
            <View style={styles.recentWrap}>
              <Text style={styles.recentTitle}>Saved filters</Text>
              {saved.map((f) => (
                <View key={f.name} style={styles.recentRow}>
                  <Pressable
                    style={styles.savedRowMain}
                    onPress={() => setRaw(f.query)}
                  >
                    <Ionicons name="bookmark" size={16} color={colors.accent} />
                    <View style={styles.savedTextWrap}>
                      <Text numberOfLines={1} style={styles.savedName}>
                        {f.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.savedQuery}>
                        {f.query}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable hitSlop={8} onPress={() => deleteSavedFilter(f.name)}>
                    <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}

      {viewerIndex !== null && rows !== null && rows.length > 0 ? (
        <ViewerModal items={rows} index={viewerIndex} onClose={() => setViewerIndex(null)} />
      ) : null}

      {saveModalFor !== null ? (
        <Pressable style={styles.modalBackdrop} onPress={() => setSaveModalFor(null)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>Save filter</Text>
            <Text style={styles.modalQuery} numberOfLines={2}>
              {saveModalFor}
            </Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Filter name"
              placeholderTextColor={colors.textFaint}
              value={saveName}
              onChangeText={setSaveName}
              autoFocus
              maxLength={60}
              onSubmitEditing={submitSaveFilter}
            />
            <View style={styles.modalActions}>
              <Pressable style={styles.modalCancel} onPress={() => setSaveModalFor(null)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalSave, saveName.trim() === '' && { opacity: 0.4 }]}
                onPress={submitSaveFilter}
              >
                <Text style={styles.modalSaveText}>Save</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = createThemedStyles({
  screen: { flex: 1, backgroundColor: colors.bg },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
  input: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 0 },
  body: { flex: 1 },
  recentWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  recentHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
  },
  recentTitle: { color: colors.textMuted, fontSize: 13, fontWeight: '700' },
  recentClear: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.xs,
  },
  recentText: { color: colors.text, fontSize: 15, flex: 1 },
  resultsHeader: {
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  resultsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
  },
  resultsCount: { color: colors.textMuted, fontSize: 13 },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
  saveBtnText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  savedRowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  savedTextWrap: { flex: 1 },
  savedName: { color: colors.text, fontSize: 15, fontWeight: '600' },
  savedQuery: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  modalTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  modalQuery: { color: colors.textMuted, fontSize: 13 },
  modalInput: {
    color: colors.text,
    fontSize: 15,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md },
  modalCancel: { paddingHorizontal: spacing.md, paddingVertical: 8 },
  modalCancelText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  modalSave: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
  },
  modalSaveText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accentDim,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '500' },
  chipClear: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipClearText: { color: colors.textMuted, fontSize: 12, fontWeight: '500' },
  cell: { flex: 1, padding: 2 },
  cellThumb: { aspectRatio: 1, width: '100%' },
  playBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: { paddingHorizontal: spacing.sm, paddingBottom: 32 },
  empty: { alignItems: 'center', paddingTop: 80, paddingHorizontal: 40, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  retryBtn: {
    marginTop: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xl,
    paddingVertical: 8,
  },
  retryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
