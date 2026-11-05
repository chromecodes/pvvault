import { ActivityIndicator, Modal, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@/lib/theme';
import type { ImportProgress } from '@/lib/types';

interface Props {
  visible: boolean;
  progress: ImportProgress | null;
}

export function ImportProgressOverlay({ visible, progress }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.title}>
            {progress?.phase === 'extract' ? 'Extracting archive…' : 'Encrypting…'}
          </Text>
          <Text style={styles.count}>{progress ? `${progress.done} / ${progress.total}` : ''}</Text>
          {progress?.current ? (
            <Text numberOfLines={1} style={styles.file}>
              {progress.current}
            </Text>
          ) : null}
          <Text style={styles.note}>AES-256-GCM · on-device</Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 16,
    padding: spacing.xl,
    width: 280,
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: { color: colors.text, fontSize: 16, fontWeight: '600' },
  count: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  file: { color: colors.textMuted, fontSize: 12, maxWidth: 220 },
  note: { color: colors.textMuted, fontSize: 11, marginTop: spacing.xs },
});
