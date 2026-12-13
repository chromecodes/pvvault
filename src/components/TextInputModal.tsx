import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, spacing, createThemedStyles} from '@/lib/theme';
import { useSheetMotion } from './motion';
import Animated from 'react-native-reanimated';

interface Props {
  title: string;
  placeholder?: string;
  description?: string;
  secure?: boolean;
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (text: string) => void;
}

export function TextInputModal({
  title,
  placeholder,
  description,
  secure,
  submitLabel,
  onClose,
  onSubmit,
}: Props) {
  const [text, setText] = useState('');

  const close = () => {
    setText('');
    onClose();
  };

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    close();
  };

  const motion = useSheetMotion(close);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={motion.close}>
      <Animated.View style={[styles.backdrop, motion.backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={motion.close} />
        <Animated.View style={[styles.card, motion.dialogStyle]}>
          <Text style={styles.title}>{title}</Text>
          {description ? <Text style={styles.description}>{description}</Text> : null}
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={placeholder ?? 'Name'}
            placeholderTextColor={colors.textMuted}
            autoFocus
            autoCorrect={false}
            secureTextEntry={secure}
            onSubmitEditing={submit}
          />
          <View style={styles.buttons}>
            <Pressable style={styles.button} onPress={close}>
              <Text style={[styles.buttonText, { color: colors.textMuted }]}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.button, !text.trim() && styles.buttonDisabled]} onPress={submit}>
              <Text style={[styles.buttonText, { color: colors.accent }, !text.trim() && { opacity: 0.4 }]}>
                {submitLabel ?? 'Create'}
              </Text>
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = createThemedStyles({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    padding: spacing.lg,
    width: 300,
    gap: spacing.md,
  },
  title: { color: colors.text, fontSize: 16, fontWeight: '600' },
  description: { color: colors.textMuted, fontSize: 13, lineHeight: 18, marginTop: -4 },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 15,
  },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.lg },
  button: { paddingHorizontal: spacing.sm, paddingVertical: 6 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
