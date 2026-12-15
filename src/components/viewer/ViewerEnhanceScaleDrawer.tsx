import { useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { MOTION } from '../motion';

export type EnhanceScaleState = 'enhance' | 'enhancing' | 'saved' | 'showing' | 'too-large' | 'unavailable';

export interface EnhanceScaleOption {
  scale: number;
  state: EnhanceScaleState;
  subtitle: string;
}

/**
 * Inline upward drawer from the Enhance utility icon: pick ×2 or ×4.
 * Saved scales switch the displayed version; unsaved scales start the run.
 */
export function ViewerEnhanceScaleDrawer({
  visible,
  options,
  bottom,
  onSelect,
  onClose,
}: {
  visible: boolean;
  options: EnhanceScaleOption[];
  /** Distance from the screen bottom to the drawer's bottom edge. */
  bottom: number;
  onSelect: (scale: number) => void;
  onClose: () => void;
}) {
  const progress = useSharedValue(visible ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(visible ? 1 : 0, { duration: MOTION.duration.quick });
  }, [progress, visible]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 10 }],
  }));

  if (!visible) return null;

  return (
    <View style={[styles.position, { bottom }]} pointerEvents="box-none">
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityElementsHidden />
      <Animated.View
        pointerEvents="auto"
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
        style={[styles.card, animatedStyle]}
      >
        <Text style={styles.header}>Enhance</Text>
        {options.map((option) => {
          const disabled = option.state === 'too-large' || option.state === 'unavailable' || option.state === 'enhancing';
          return (
            <Pressable
              key={option.scale}
              accessibilityRole="button"
              accessibilityLabel={`Enhance ${option.scale} times. ${option.subtitle}`}
              accessibilityState={{ disabled, selected: option.state === 'showing' }}
              disabled={disabled}
              onPress={() => onSelect(option.scale)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed, disabled && styles.disabled]}
            >
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>×{option.scale}</Text>
                <Text style={styles.rowSubtitle}>{option.subtitle}</Text>
              </View>
              {option.state === 'enhancing' ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : option.state === 'showing' ? (
                <Ionicons name="checkmark-circle" size={20} color="#7ee2a0" />
              ) : option.state === 'saved' ? (
                <Ionicons name="checkmark-circle-outline" size={20} color="rgba(255,255,255,0.75)" />
              ) : (
                <Ionicons name="sparkles-outline" size={20} color="rgba(255,255,255,0.85)" />
              )}
            </Pressable>
          );
        })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  position: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  card: {
    position: 'absolute',
    left: 12,
    bottom: 0,
    minWidth: 196,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.78)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    color: 'rgba(255,255,255,0.55)',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  rowText: { flex: 1, gap: 1 },
  rowTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  rowSubtitle: { color: 'rgba(255,255,255,0.62)', fontSize: 11 },
  pressed: { backgroundColor: 'rgba(255,255,255,0.12)' },
  disabled: { opacity: 0.45 },
});
