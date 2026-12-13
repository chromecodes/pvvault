/* eslint-disable react-hooks/immutability -- reanimated shared values are
 * intentionally mutated in animation callbacks and gesture handlers. */
import { useCallback, useEffect } from 'react';
import { Pressable, StyleProp, ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

/**
 * Shared motion language: short, ease-out, GPU-driven entrances, sheet
 * transitions and spring press feedback. Kept deliberately subtle so content
 * stays readable and lists don't feel sluggish.
 */
export const MOTION = {
  duration: { quick: 160, normal: 240, slow: 360 },
  easing: { standard: Easing.out(Easing.cubic), exit: Easing.in(Easing.cubic) },
  spring: { damping: 18, stiffness: 220, mass: 0.9 },
  stagger: 24,
} as const;

export function useEntrance({
  y = 14,
  scale = 1,
  duration = MOTION.duration.normal,
  delay = 0,
}: {
  y?: number;
  scale?: number;
  duration?: number;
  delay?: number;
} = {}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      progress.value = withTiming(1, { duration, easing: MOTION.easing.standard });
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, duration, progress]);
  return useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: (1 - progress.value) * y },
      { scale: scale + (1 - scale) * progress.value },
    ],
  }));
}

/** Entrance for list/collection items; delay is capped for long lists. */
export function MotionItem({
  children,
  index = 0,
  y = 14,
  style,
}: {
  children: React.ReactNode;
  index?: number;
  y?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const delay = Math.min(index, 12) * MOTION.stagger;
  const animatedStyle = useEntrance({ y, delay });
  return <Animated.View style={[animatedStyle, style]}>{children}</Animated.View>;
}

/**
 * Sheet/dialog backdrop + panel motion with animated dismiss.
 *
 * `nativeModalExit`: for screens mounted inside an RN <Modal>, skip the reanimated
 * exit and dismiss immediately — on Android 15/ColorOS the custom exit races the
 * native modal window dismissal and the dim scrim can stick as a full-screen gray.
 * Use `animationType="fade"` on the Modal so the OS owns the close transition.
 */
export function useSheetMotion(
  onClose: () => void,
  dismissDisabled = false,
  nativeModalExit = true,
) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, {
      duration: MOTION.duration.normal,
      easing: MOTION.easing.standard,
    });
  }, [progress]);

  const close = useCallback(() => {
    if (dismissDisabled) return;
    if (nativeModalExit) {
      onClose();
      return;
    }
    progress.value = withTiming(0, { duration: MOTION.duration.quick, easing: MOTION.easing.exit }, (finished) => {
      if (finished) onClose();
    });
  }, [dismissDisabled, nativeModalExit, onClose, progress]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 64 }],
  }));
  const dialogStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: (1 - progress.value) * 12 },
      { scale: 0.96 + progress.value * 0.04 },
    ],
  }));

  return { close, backdropStyle, sheetStyle, dialogStyle };
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Spring press feedback without changing layout or hit areas. */
export function MotionPressable({
  children,
  style,
  onPress,
  onLongPress,
  disabled,
  scale = 0.97,
  hitSlop = 8,
  accessibilityLabel,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  scale?: number;
  hitSlop?: number;
  accessibilityLabel?: string;
}) {
  const pressed = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressed.value }],
  }));
  return (
    <AnimatedPressable
      style={[animatedStyle, style]}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityLabel={accessibilityLabel}
      onPressIn={() => {
        pressed.value = withTiming(scale, { duration: 90 });
      }}
      onPressOut={() => {
        pressed.value = withSpring(1, MOTION.spring);
      }}
    >
      {children}
    </AnimatedPressable>
  );
}
