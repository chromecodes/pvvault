import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { colors, radius } from '@/lib/theme';
import type { ViewerAction, ViewerActionId } from '@/lib/viewer-actions';
import { MOTION } from '../motion';
import { ViewerUtilityTray } from './ViewerUtilityTray';
import { ViewerEnhanceScaleDrawer, type EnhanceScaleOption } from './ViewerEnhanceScaleDrawer';

interface ViewerChromeProps {
  visible: boolean;
  position: number;
  total: number;
  isFavorite: boolean;
  utilityOpen: boolean;
  utilityActions: ViewerAction[];
  enhanceDrawerOpen: boolean;
  enhanceOptions: EnhanceScaleOption[];
  /** Lift the bottom row clear of the video player's own control bar. */
  isVideo?: boolean;
  /** Scale of the enhanced version on screen (for the status pill), if any. */
  enhancedScale?: number | null;
  showUtility: boolean;
  onClose: () => void;
  onFavorite: () => void;
  onShare: () => void;
  onMenu: () => void;
  onInfo: () => void;
  onToggleUtility: () => void;
  onUtilityAction: (id: ViewerActionId) => void;
  onEnhanceScale: (scale: number) => void;
  onCloseEnhanceDrawer: () => void;
}

/** Media-first chrome with direct favorites/share and compact utility tray. */
export function ViewerChrome(props: ViewerChromeProps) {
  const insets = useSafeAreaInsets();
  const opacity = useSharedValue(props.visible ? 1 : 0);
  useEffect(() => {
    opacity.value = withTiming(props.visible ? 1 : 0, { duration: MOTION.duration.quick });
  }, [opacity, props.visible]);
  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View
      pointerEvents={props.visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!props.visible}
      importantForAccessibility={props.visible ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, animatedStyle, styles.touchLayer]}
    >
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <ViewerIconButton icon="close" label="Close viewer" onPress={props.onClose} />
        <View style={[styles.countWrap, { top: insets.top + 8 }]} pointerEvents="none">
          <Text style={styles.count}>{props.total > 0 ? `${props.position} / ${props.total}` : ''}</Text>
        </View>
        <View style={styles.topActions}>
          <ViewerIconButton
            icon={props.isFavorite ? 'heart' : 'heart-outline'}
            label={props.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            selected={props.isFavorite}
            onPress={props.onFavorite}
          />
          <ViewerIconButton icon="share-outline" label="Share" onPress={props.onShare} />
          <ViewerIconButton icon="menu-outline" label="More options" onPress={props.onMenu} />
        </View>
      </View>

      <View
        style={[
          styles.bottomBar,
          // VideoPlayer's bottom chrome (seek row + controls) is ~102dp tall
          // and anchored to the screen edge; hoist Info above it so the two
          // don't overlap (the tray anchor is hidden for videos anyway).
          { bottom: Math.max(insets.bottom, 12) + 12 + (props.isVideo ? 108 : 0) },
        ]}
        pointerEvents="box-none"
      >
        {props.showUtility ? (
          <>
            <ViewerIconButton
              icon="build-outline"
              label="Enhance utilities"
              expanded={props.utilityOpen}
              onPress={props.onToggleUtility}
            />
            <ViewerUtilityTray visible={props.utilityOpen} actions={props.utilityActions} onAction={props.onUtilityAction} />
          </>
        ) : null}
        <View style={styles.bottomSpacer} pointerEvents="none" />
        <ViewerIconButton icon="information-circle-outline" label="Info" onPress={props.onInfo} />
      </View>

      <ViewerEnhanceScaleDrawer
        visible={props.enhanceDrawerOpen && props.visible}
        options={props.enhanceOptions}
        bottom={Math.max(insets.bottom, 12) + 12 + 56}
        onSelect={props.onEnhanceScale}
        onClose={props.onCloseEnhanceDrawer}
      />
    </Animated.View>
  );
}

function ViewerIconButton({
  icon,
  label,
  onPress,
  selected = false,
  expanded,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  selected?: boolean;
  expanded?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, expanded }}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={23} color={selected ? '#ff7187' : '#fff'} />
    </Pressable>
  );
}

export function ViewerStatusPill({
  enhancing,
  progress,
  hasEnhanced,
  enhancedScale,
  showingOriginal,
  hidden = false,
  onToggleVersion,
}: {
  enhancing: boolean;
  progress?: string;
  hasEnhanced: boolean;
  /** Scale of the displayed enhanced version (2 or 4), when known. */
  enhancedScale?: number | null;
  showingOriginal: boolean;
  hidden?: boolean;
  onToggleVersion: () => void;
}) {
  const insets = useSafeAreaInsets();
  if (hidden || (!enhancing && !hasEnhanced)) return null;
  const scaleLabel = `${enhancedScale ?? 2}×`;
  const label = enhancing ? 'Enhancing image' : showingOriginal ? 'Original image' : `Enhanced ${scaleLabel} image`;
  return (
    <View style={[styles.statusPosition, { bottom: Math.max(insets.bottom, 16) + 66 }]} pointerEvents="box-none">
      <Pressable
        disabled={enhancing}
        accessibilityRole={enhancing ? undefined : 'button'}
        accessibilityLabel={enhancing ? label : `${label}. ${showingOriginal ? `Show enhanced ${scaleLabel}` : 'Show original'}`}
        onPress={onToggleVersion}
        style={({ pressed }) => [styles.statusPill, pressed && styles.pressed]}
      >
        <Ionicons name={enhancing ? 'sparkles' : 'swap-horizontal-outline'} size={14} color={enhancing ? colors.accent : colors.ok} />
        <Text style={styles.statusText}>{enhancing ? progress || 'Enhancing…' : showingOriginal ? 'Original' : `Enhanced ${scaleLabel}`}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Keep the interactive chrome above the native video/gesture surface on
  // Android; visual ordering alone did not guarantee touch ordering.
  touchLayer: { zIndex: 20 },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 8 },
  topActions: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' },
  countWrap: { position: 'absolute', left: 0, right: 0, bottom: 8, alignItems: 'center', justifyContent: 'center' },
  count: {
    color: 'rgba(255,255,255,0.94)', fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.85)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4,
  },
  iconButton: {
    width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.48)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.2)',
  },
  pressed: { opacity: 0.65 },
  bottomBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  bottomSpacer: { flex: 1 },
  statusPosition: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  statusPill: {
    minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: 'rgba(0,0,0,0.72)', borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 8,
  },
  statusText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
