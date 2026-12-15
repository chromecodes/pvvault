import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';
import { getFolder } from '@/lib/db';
import { parseFileMeta } from '@/lib/metadata';
import { parseExifDate } from '@/lib/exif';
import { formatBytes, formatDate, formatDuration } from '@/lib/format';
import { colors, radius, spacing, createThemedStyles } from '@/lib/theme';
import type { VaultItem } from '@/lib/types';
import { useSheetMotion } from '../motion';

const ORIENTATION: Record<number, string> = {
  1: 'Normal', 2: 'Mirror horizontal', 3: 'Rotate 180°', 4: 'Mirror vertical',
  5: 'Mirror horizontal + 270° CW', 6: 'Rotate 90° CW', 7: 'Mirror horizontal + 90° CW', 8: 'Rotate 270° CW',
};
const EXPOSURE_PROGRAM: Record<number, string> = {
  0: 'Not defined', 1: 'Manual', 2: 'Program AE', 3: 'Aperture priority', 4: 'Shutter priority',
  5: 'Creative', 6: 'Action', 7: 'Portrait', 8: 'Landscape',
};
const METERING: Record<number, string> = {
  0: 'Unknown', 1: 'Average', 2: 'Center-weighted', 3: 'Spot', 4: 'Multi-spot', 5: 'Pattern', 6: 'Partial', 255: 'Other',
};

function round1(value: unknown): string {
  const v = Number(value);
  if (!Number.isFinite(v)) return String(value);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function formatExposure(value: unknown): string | null {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return null;
  return v >= 1 ? `${round1(v)} s` : `1/${Math.round(1 / v)} s`;
}

function formatStamp(value: string): string {
  const parsed = parseExifDate(value);
  return parsed ? formatDate(parsed) : value;
}

/** Human-readable rendering of a single EXIF field. */
function exifDisplay(name: string, value: string | number): string {
  const num = Number(value);
  switch (name) {
    case 'ExposureTime': return formatExposure(value) ?? String(value);
    case 'FNumber': return `f/${round1(value)}`;
    case 'ApertureValue':
    case 'MaxApertureValue': return Number.isFinite(num) ? `f/${round1(Math.pow(2, num / 2))}` : String(value);
    case 'FocalLength':
    case 'FocalLengthIn35mmFormat': return `${round1(value)} mm`;
    case 'ExposureCompensation': return `${num >= 0 ? '+' : ''}${round1(value)} EV`;
    case 'Orientation': return ORIENTATION[num] ?? String(value);
    case 'ResolutionUnit': return num === 2 ? 'inches' : num === 3 ? 'cm' : String(value);
    case 'Flash': return num === 0 ? 'Did not fire' : num & 1 ? 'Fired' : 'Did not fire';
    case 'ExposureProgram': return EXPOSURE_PROGRAM[num] ?? String(value);
    case 'MeteringMode': return METERING[num] ?? String(value);
    case 'WhiteBalance': return num === 0 ? 'Auto' : num === 1 ? 'Manual' : String(value);
    case 'ExposureMode': return ['Auto', 'Manual', 'Bracket'][num] ?? String(value);
    case 'SceneCaptureType': return ['Standard', 'Landscape', 'Portrait', 'Night'][num] ?? String(value);
    case 'ColorSpace': return num === 1 ? 'sRGB' : num === 0xffff ? 'Adobe RGB' : String(value);
    case 'GPSAltitude': return `${round1(value)} m`;
    case 'DateTime':
    case 'DateTimeOriginal':
    case 'DateTimeDigitized': return formatStamp(String(value));
    default: return String(value);
  }
}

interface ViewerInfoSheetProps {
  item: VaultItem;
  onClose: () => void;
  onRemoveEnhanced?: () => void;
  onMove?: () => void;
}

export function ViewerInfoSheet({ item, onClose, onRemoveEnhanced, onMove }: ViewerInfoSheetProps) {
  const insets = useSafeAreaInsets();
  const [folderName, setFolderName] = useState<string | null>(item.folder_id ? null : 'Unfiled');
  const [copied, setCopied] = useState<string | null>(null);
  const [rawOpen, setRawOpen] = useState(false);

  useEffect(() => {
    if (!item.folder_id) return;
    let alive = true;
    getFolder(item.folder_id).then((folder) => {
      if (alive) setFolderName(folder?.name ?? '—');
    }).catch(() => {});
    return () => { alive = false; };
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
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 1200);
    } catch {
      try { await Share.share({ message: value }); } catch { /* user dismissed */ }
    }
  };

  const fileRows: [string, string][] = [
    ['Type', item.type === 'video' ? 'Video' : 'Image'],
    ['Size', formatBytes(item.size)],
    ...(item.width && item.height ? ([['Dimensions', `${item.width} × ${item.height}`]] as [string, string][]) : []),
    ...(item.mime ? ([['Format', item.mime]] as [string, string][]) : []),
    ...(item.ext ? ([['Extension', item.ext.toUpperCase()]] as [string, string][]) : []),
    ...(item.duration_ms ? ([['Duration', formatDuration(item.duration_ms)]] as [string, string][]) : []),
    ...(item.date_taken ? ([['Taken', formatDate(item.date_taken)]] as [string, string][]) : []),
    ['Added', formatDate(item.date_added)],
    ['Folder', folderName ?? '…'],
  ];
  const exifList: [string, string][] = exif ? Object.entries(exif).map(([key, value]) => [key, exifDisplay(key, value)]) : [];
  const extraList = extras ? Object.entries(extras) : [];
  const allText = [
    `# ${item.name}`, '',
    ...fileRows.map(([label, value]) => `${label}: ${value}`),
    ...(exifList.length ? ['', '[EXIF]', ...exifList.map(([label, value]) => `${label}: ${value}`)] : []),
    ...(extraList.length ? ['', '[Metadata]', ...extraList.map(([label, value]) => `${label}: ${value}`)] : []),
  ].join('\n');
  const motion = useSheetMotion(onClose);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={motion.close}>
      <Animated.View style={[styles.backdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} accessibilityLabel="Close information" />
        <Animated.View style={[styles.sheet, motion.sheetStyle, { paddingBottom: Math.max(insets.bottom, 20) }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text numberOfLines={1} style={styles.title}>{item.name}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy all metadata"
              style={styles.copyAllButton}
              onPress={() => void copy('__all__', allText)}
            >
              <Ionicons name={copied === '__all__' ? 'checkmark' : 'copy-outline'} size={15} color={copied === '__all__' ? colors.ok : colors.accent} />
              <Text style={[styles.copyAllText, copied === '__all__' && { color: colors.ok }]}>
                {copied === '__all__' ? 'Copied' : 'Copy all'}
              </Text>
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <DetailSection title="File">
              {fileRows.map(([label, value]) => (
                <DetailRow key={label} id={`file:${label}`} label={label} value={value} copied={copied} onCopy={copy} />
              ))}
            </DetailSection>
            {exifList.length > 0 ? (
              <DetailSection title={`EXIF · ${exifList.length} fields`}>
                {exifList.map(([label, value]) => (
                  <DetailRow key={label} id={`exif:${label}`} label={label} value={value} copied={copied} onCopy={copy} />
                ))}
              </DetailSection>
            ) : null}
            {extraList.length > 0 ? (
              <DetailSection title={`Metadata · ${extraList.length} fields`}>
                {extraList.map(([label, value]) => (
                  <DetailRow key={label} id={`meta:${label}`} label={label} value={String(value)} copied={copied} onCopy={copy} />
                ))}
              </DetailSection>
            ) : null}
            {sidecar ? (
              <DetailSection title="Metadata file">
                <View style={styles.detailRow}>
                  <View style={styles.detailText}>
                    <Text style={styles.detailLabel}>{sidecar.name}</Text>
                    <Text style={styles.detailValue}>{sidecar.path ? 'Saved with this item' : 'Not saved'} · {sidecar.text.length} chars</Text>
                  </View>
                  <CopyButton done={copied === '__raw__'} onPress={() => void copy('__raw__', sidecar.text)} label="Copy raw metadata" />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: rawOpen }}
                  onPress={() => setRawOpen((open) => !open)}
                  style={styles.rawToggle}
                >
                  <Ionicons name={rawOpen ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
                  <Text style={styles.rawToggleText}>{rawOpen ? 'Hide raw file' : 'Show raw file'}</Text>
                </Pressable>
                {rawOpen ? <View style={styles.sidecarBox}><Text selectable style={styles.sidecarText}>{sidecar.text}</Text></View> : null}
              </DetailSection>
            ) : null}
            {onRemoveEnhanced ? (
              <DetailSection title="Enhanced version">
                <View style={styles.detailRow}>
                  <View style={styles.detailText}>
                    <Text style={styles.detailLabel}>2× upscale</Text>
                    <Text style={styles.detailValue}>Saved with this item — used by the viewer toggle, Share, and vault backup</Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel="Remove enhanced version" hitSlop={8} style={styles.copyButton} onPress={onRemoveEnhanced}>
                    <Ionicons name="trash-outline" size={16} color={colors.danger} />
                  </Pressable>
                </View>
              </DetailSection>
            ) : null}
            {onMove ? (
              <Pressable accessibilityRole="button" style={styles.moveButton} onPress={onMove}>
                <Ionicons name="folder-open-outline" size={18} color={colors.accent} />
                <Text style={styles.moveText}>Move to folder</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={styles.detailSection}><Text style={styles.sectionLabel}>{title}</Text><View style={styles.detailRows}>{children}</View></View>;
}

function DetailRow({ id, label, value, copied, onCopy }: {
  id: string; label: string; value: string; copied: string | null; onCopy: (id: string, value: string) => void;
}) {
  return (
    <View style={styles.detailRow}>
      <View style={styles.detailText}><Text style={styles.detailLabel}>{label}</Text><Text selectable style={styles.detailValue}>{value}</Text></View>
      <CopyButton done={copied === id} onPress={() => void onCopy(id, value)} label={`Copy ${label}`} />
    </View>
  );
}

function CopyButton({ done, onPress, label }: { done: boolean; onPress: () => void; label: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={styles.copyButton} onPress={onPress}>
      <Ionicons name={done ? 'checkmark' : 'copy-outline'} size={16} color={done ? colors.ok : colors.textMuted} />
    </Pressable>
  );
}

const styles = createThemedStyles({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.62)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.surfaceElevated, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.lg, paddingTop: 10, gap: spacing.md, height: '92%' },
  handle: { alignSelf: 'center', width: 42, height: 4, borderRadius: 2, backgroundColor: colors.line },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', flex: 1 },
  copyAllButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radius.pill, paddingHorizontal: 12, backgroundColor: colors.accentDim },
  copyAllText: { color: colors.accentBright, fontSize: 12, fontWeight: '700' },
  scroll: { flex: 1 },
  scrollContent: { gap: spacing.xl, paddingBottom: spacing.lg },
  sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '700', letterSpacing: 0.2 },
  detailSection: { gap: spacing.sm },
  detailRows: { gap: spacing.md },
  detailRow: { minHeight: 40, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  detailText: { flex: 1, gap: 2 },
  detailLabel: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  detailValue: { color: colors.text, fontSize: 14, lineHeight: 20 },
  copyButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  sidecarBox: { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineSoft, borderRadius: radius.md, padding: spacing.md, maxHeight: 200 },
  sidecarText: { color: colors.text, fontSize: 12, lineHeight: 17 },
  rawToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
  rawToggleText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  moveButton: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: 16, backgroundColor: colors.accentDim },
  moveText: { color: colors.accentBright, fontSize: 13, fontWeight: '600' },
});
