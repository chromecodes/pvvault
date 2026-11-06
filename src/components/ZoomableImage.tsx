import { type StyleProp, type ImageStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  clamp,
} from 'react-native-reanimated';

/**
 * Pinch-zoom + double-tap-zoom + pan-when-zoomed image, plus the gallery
 * signature: vertical drag (when not zoomed) drives swipe-down-to-dismiss.
 * Mount fresh per image (parent should key by item id).
 */
export function ZoomableImage({
  uri,
  style,
  onTap,
  onDismissDrag,
  onDismissEnd,
}: {
  uri: string;
  style?: StyleProp<ImageStyle>;
  onTap?: () => void;
  onDismissDrag?: (dy: number) => void;
  onDismissEnd?: (dy: number, vy: number) => void;
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const settle = () => {
    'worklet';
    if (scale.value <= 1.05) {
      scale.value = withTiming(1);
      translateX.value = withTiming(0);
      translateY.value = withTiming(0);
    }
  };

  const pinch = Gesture.Pinch()
    .onStart(() => {
      savedScale.value = scale.value;
    })
    .onUpdate((e) => {
      scale.value = clamp(savedScale.value * e.scale, 1, 5);
    })
    .onEnd(() => {
      settle();
    });

  const pan = Gesture.Pan()
    .minDistance(6)
    .onStart(() => {
      savedTx.value = translateX.value;
      savedTy.value = translateY.value;
    })
    .onUpdate((e) => {
      if (scale.value > 1) {
        translateX.value = savedTx.value + e.translationX;
        translateY.value = savedTy.value + e.translationY;
      }
    })
    .onEnd(() => {
      settle();
    });

  // vertical drag (only when not zoomed) → swipe-down-to-dismiss
  const dismissPan = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetY([-14, 14])
    .failOffsetX([-18, 18])
    .onUpdate((e) => {
      if (scale.value <= 1.05) onDismissDrag?.(e.translationY);
    })
    .onEnd((e) => {
      if (scale.value <= 1.05) onDismissEnd?.(e.translationY, e.velocityY);
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((_e, success) => {
      if (!success) return;
      if (scale.value > 1.05) {
        scale.value = withTiming(1);
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
      } else {
        scale.value = withTiming(2.5);
      }
    });

  // single tap (fires only if double-tap failed) → chrome toggle
  const singleTap = Gesture.Tap()
    .runOnJS(true)
    .onEnd((_e, success) => {
      if (success) onTap?.();
    });

  const gesture = Gesture.Simultaneous(
    pinch,
    pan,
    dismissPan,
    Gesture.Exclusive(doubleTap, singleTap)
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.Image
          source={{ uri }}
          style={[style, animatedStyle]}
          resizeMode="contain"
        />
      </Animated.View>
    </GestureDetector>
  );
}
