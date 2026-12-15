/* eslint-disable react-hooks/refs -- PanResponder callbacks read layout refs only during touch events. */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { PanResponder, Pressable, Text, View, type AccessibilityActionEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@/lib/theme';
import { settingsStyles as styles } from './settingsStyles';

export function SettingsGroup({ title, icon, children }: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Ionicons name={icon} size={17} color={colors.accent} />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

export function SettingField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

export function ChipRow<T extends string | number>({
  options,
  value,
  onChange,
  compare = (a, b) => Math.abs((a as number) - (b as number)) < 0.001,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  compare?: (a: T, b: T) => boolean;
  label?: string;
}) {
  return (
    <View style={styles.chipRow}>
      {options.map((option) => {
        const active = compare(value, option.value);
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="button"
            accessibilityLabel={label ? `${label}: ${option.label}` : option.label}
            accessibilityState={{ selected: active }}
            style={[styles.chip, active && styles.chipOn]}
            onPress={() => onChange(option.value)}
          >
            <Text style={[styles.chipText, active && styles.chipTextOn]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function similarityLabel(value: number): string {
  if (value < 0.76) return 'Loose';
  if (value < 0.85) return 'Balanced';
  if (value < 0.93) return 'Tight';
  return 'Very tight';
}

export function SimilarityValue({ value }: { value: number }) {
  return (
    <View style={styles.sliderValueRow}>
      <Text style={styles.sliderValue}>{value.toFixed(2)}</Text>
      <View style={styles.sliderTag}><Text style={styles.sliderTagText}>{similarityLabel(value)}</Text></View>
    </View>
  );
}

/** Existing no-dependency slider with a larger target and accessibility actions. */
export function SimilaritySlider({ value, min, max, step, onChange, label }: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  label: string;
}) {
  const widthRef = useRef(0);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });

  const clampStep = useCallback((next: number) => {
    const snapped = Math.round((next - min) / step) * step + min;
    return Number(Math.max(min, Math.min(max, snapped)).toFixed(3));
  }, [min, max, step]);

  const setFromX = useCallback((x: number) => {
    const width = widthRef.current;
    if (width <= 0) return;
    onChangeRef.current(clampStep(min + Math.max(0, Math.min(1, x / width)) * (max - min)));
  }, [clampStep, max, min]);

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => setFromX(event.nativeEvent.locationX),
    onPanResponderMove: (event) => setFromX(event.nativeEvent.locationX),
    onPanResponderTerminationRequest: () => false,
  }), [setFromX]);

  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === 'increment') onChange(clampStep(value + step));
    if (event.nativeEvent.actionName === 'decrement') onChange(clampStep(value - step));
  };

  return (
    <View style={styles.sliderBlock}>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: Math.round(min * 100), max: Math.round(max * 100), now: Math.round(value * 100), text: value.toFixed(2) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={onAccessibilityAction}
        style={styles.slider}
        onLayout={(event) => { widthRef.current = event.nativeEvent.layout.width; }}
        {...responder.panHandlers}
      >
        <View style={styles.sliderRail} />
        <View style={[styles.sliderFill, { width: `${ratio * 100}%` }]} />
        <View style={[styles.sliderThumb, { left: `${ratio * 100}%` }]} />
      </View>
      <View style={styles.sliderScale}><Text style={styles.sliderScaleText}>{min.toFixed(2)}</Text><Text style={styles.sliderScaleText}>{max.toFixed(2)}</Text></View>
    </View>
  );
}

export function SecurityRow({ icon, text, tone = 'ok' }: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  tone?: 'ok' | 'warning';
}) {
  return (
    <View style={styles.securityRow}>
      <View style={styles.securityCheck}>
        <Ionicons name={tone === 'ok' ? 'checkmark' : 'warning'} size={12} color={tone === 'ok' ? colors.ok : colors.danger} />
      </View>
      <Ionicons name={icon} size={16} color={colors.textMuted} />
      <Text style={styles.securityRowText}>{text}</Text>
    </View>
  );
}

export const Divider = () => <View style={styles.divider} />;
