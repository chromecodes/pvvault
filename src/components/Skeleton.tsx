/* eslint-disable react-hooks/refs -- animated refs are read for their style value. */
import { useEffect, useRef } from 'react';
import { Animated, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, spacing, createThemedStyles} from '@/lib/theme';

/** A shimmering placeholder block. */
export function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const opacity = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 650, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.35, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View style={[styles.block, style, { opacity }]} />;
}

/** Skeleton for the Stories tab: two-column portrait cards. */
export function StoriesSkeleton({ count = 6 }: { count?: number }) {
  return (
    <View style={styles.storyGrid}>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={styles.storyCard}>
          <Skeleton style={styles.storyCover} />
          <View style={styles.storyFooter}>
            <Skeleton style={styles.storyTitle} />
            <Skeleton style={styles.storySub} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Skeleton for media grids: uniform square cells. */
export function GridSkeleton({
  columns = 3,
  count = 12,
  gap = 4,
}: {
  columns?: number;
  count?: number;
  gap?: number;
}) {
  return (
    <View style={[styles.grid, { paddingHorizontal: spacing.sm }]}>
      {Array.from({ length: count }).map((_, i) => (
        <View
          key={i}
          style={{
            width: `${100 / columns}%`,
            padding: gap / 2,
          }}
        >
          <Skeleton style={styles.cell} />
        </View>
      ))}
    </View>
  );
}

/** Skeleton for the story player while the MP4 is encoded. */
export function StoryPlayerSkeleton({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  return (
    <View style={[styles.player, { width, height }]}>
      <Skeleton style={styles.playerFrame} />
      <View style={styles.playerBars}>
        <Skeleton style={styles.playerBarWide} />
        <Skeleton style={styles.playerBarNarrow} />
      </View>
    </View>
  );
}

const styles = createThemedStyles({
  block: { backgroundColor: colors.surfaceElevated, borderRadius: radius.sm },

  storyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  storyCard: { width: '50%', padding: spacing.xs },
  storyCover: { width: '100%', aspectRatio: 3 / 4, borderRadius: radius.lg },
  storyFooter: { paddingTop: spacing.sm, gap: 6 },
  storyTitle: { width: '70%', height: 12, borderRadius: 6 },
  storySub: { width: '45%', height: 10, borderRadius: 5 },

  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '100%', aspectRatio: 1, borderRadius: radius.sm },

  player: { alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  playerFrame: { width: '70%', aspectRatio: 9 / 16, borderRadius: radius.lg },
  playerBars: { alignItems: 'center', gap: spacing.sm, width: '100%' },
  playerBarWide: { width: '60%', height: 12, borderRadius: 6 },
  playerBarNarrow: { width: '40%', height: 10, borderRadius: 5 },
});
