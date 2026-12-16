import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  clamp,
} from 'react-native-reanimated';

/**
 * Pinch-zoom (focal-point anchored) + double-tap-zoom + pan-when-zoomed image,
 * plus the gallery signature: vertical drag (when not zoomed) drives
 * swipe-down-to-dismiss.
 * Mount fresh per image (parent should key by item id).
 */
export function ZoomableImage({
  uri,
  style,
  onTap,
  onDismissDrag,
  onDismissEnd,
  maxZoom = 5,
  contentFit = 'contain',
}: {
  uri: string;
  style?: StyleProp<ViewStyle>;
  onTap?: () => void;
  onDismissDrag?: (dy: number) => void;
  onDismissEnd?: (dy: number, vy: number) => void;
  /** 1.4.0 Image setting cap; default preserves the pre-1.4 behaviour. */
  maxZoom?: number;
  contentFit?: 'contain' | 'cover';
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  // Decorated-view size (focal coords are view-relative; the transform's origin
  // is the view center) + pan bookkeeping for incremental deltas.
  const viewW = useSharedValue(0);
  const viewH = useSharedValue(0);
  const lastPanX = useSharedValue(0);
  const lastPanY = useSharedValue(0);
  const prevPointers = useSharedValue(0);

  const settle = () => {
    'worklet';
    if (scale.value <= 1.05) {
      scale.value = withTiming(1);
      translateX.value = withTiming(0);
      translateY.value = withTiming(0);
    }
  };

  // Focal-point zoom: each frame re-anchors so the content under the midpoint
  // of the fingers stays under it. Transform order translate→scale means
  // pos = t + s·c (origin = view center), so keeping f fixed while scaling by
  // k requires: t' = f + k·(t − f).
  const pinch = Gesture.Pinch()
    .onStart(() => {
      savedScale.value = scale.value;
    })
    .onUpdate((e) => {
      const next = clamp(savedScale.value * e.scale, 1, maxZoom);
      const k = next / scale.value;
      const fx = e.focalX - viewW.value / 2;
      const fy = e.focalY - viewH.value / 2;
      translateX.value = fx + k * (translateX.value - fx);
      translateY.value = fy + k * (translateY.value - fy);
      scale.value = next;
    })
    .onEnd(() => {
      settle();
    });

  // One-finger drag while zoomed. Incremental deltas (not saved+translation)
  // so it composes with the pinch's focal re-anchoring. Suppressed while a
  // second pointer is down or the count just changed: pan's translation is
  // centroid-based, so a finger landing/lifting would teleport the image.
  const pan = Gesture.Pan()
    .minDistance(6)
    // At 1× this handler must fail immediately so native PagerView owns
    // horizontal page swipes. Manual activation lets zoomed pan work without
    // putting a failOffsetX cap on horizontal panning while zoomed.
    .manualActivation(true)
    .onTouchesMove((_e, manager) => {
      if (scale.value > 1) manager.activate();
      else manager.fail();
    })
    .onStart((e) => {
      lastPanX.value = 0;
      lastPanY.value = 0;
      prevPointers.value = e.numberOfPointers;
    })
    .onUpdate((e) => {
      const dx = e.translationX - lastPanX.value;
      const dy = e.translationY - lastPanY.value;
      lastPanX.value = e.translationX;
      lastPanY.value = e.translationY;
      const countChanged = e.numberOfPointers !== prevPointers.value;
      prevPointers.value = e.numberOfPointers;
      if (scale.value > 1 && e.numberOfPointers === 1 && !countChanged) {
        translateX.value += dx;
        translateY.value += dy;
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
      <Animated.View
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
        onLayout={(e) => {
          viewW.value = e.nativeEvent.layout.width;
          viewH.value = e.nativeEvent.layout.height;
        }}
      >
        {/* expo-image, not RN Image: RN decodes the FULL-resolution photo into
          * a software bitmap on the Java heap (48+ MB per 12 MP shot — the
          * viewer OOM-crashed the app). expo-image (Glide) downsamples to the
          * view size and decodes into native/graphics memory instead. */}
        <Animated.View style={[style, animatedStyle]}>
          <Image
            source={{ uri }}
            style={StyleSheet.absoluteFill}
            contentFit={contentFit}
            recyclingKey={uri}
            transition={100}
          />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}
