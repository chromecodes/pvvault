import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, spacing } from '@/lib/theme';

interface Props {
  title: string;
  placeholder?: string;
  onClose: () => void;
  onSubmit: (text: string) => void;
}

export function TextInputModal({ title, placeholder, onClose, onSubmit }: Props) {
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

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={() => {}}>
          <Text style={styles.title}>{title}</Text>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={placeholder ?? 'Name'}
            placeholderTextColor={colors.textMuted}
            autoFocus
            autoCorrect={false}
            onSubmitEditing={submit}
          />
          <View style={styles.buttons}>
            <Pressable style={styles.button} onPress={close}>
              <Text style={[styles.buttonText, { color: colors.textMuted }]}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.button, !text.trim() && styles.buttonDisabled]} onPress={submit}>
              <Text style={[styles.buttonText, { color: colors.accent }, !text.trim() && { opacity: 0.4 }]}>
                Create
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
