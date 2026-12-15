import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { ViewerAction, ViewerActionId } from '@/lib/viewer-actions';
import { MOTION } from '../motion';

/** Compact horizontal utility tray that opens to the right of its anchor. */
export function ViewerUtilityTray({
  visible,
  actions,
  onAction,
}: {
  visible: boolean;
  actions: ViewerAction[];
  onAction: (id: ViewerActionId) => void;
}) {
  const progress = useSharedValue(visible ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(visible ? 1 : 0, { duration: MOTION.duration.quick });
  }, [progress, visible]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateX: (1 - progress.value) * -10 }],
  }));

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[styles.tray, animatedStyle]}
    >
      {actions.map((action) => (
        <Pressable
          key={action.id}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          accessibilityHint={action.hint}
          accessibilityState={{ disabled: !!action.disabled }}
          disabled={action.disabled}
          onPress={() => onAction(action.id)}
          style={({ pressed }) => [styles.button, pressed && styles.pressed, action.disabled && styles.disabled]}
        >
          <Ionicons name={action.icon} size={21} color="#fff" />
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  tray: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 48,
    paddingHorizontal: 4,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  button: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: 'rgba(255,255,255,0.14)' },
  disabled: { opacity: 0.32 },
});
