import React from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { KWIK_LOGO_SVG_PATH, LIGHT_THEME, RADII, SPACING, TOUCH_TARGET_MIN, TYPE_SCALE } from '@kwik/design';

export function KwikLogoMark({ size = 28, color = LIGHT_THEME.action, bg = LIGHT_THEME.paper }: { size?: number; color?: string; bg?: string }) {
  return (
    <Svg width={size} height={size} viewBox={KWIK_LOGO_SVG_PATH.viewBox} accessibilityLabel="kwik" role="img">
      <Path d={KWIK_LOGO_SVG_PATH.stem} stroke={color} strokeWidth={3.4} strokeLinecap="round" fill="none" />
      <Path d={KWIK_LOGO_SVG_PATH.upperArm} stroke={color} strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <Path d={KWIK_LOGO_SVG_PATH.lowerArmTop} stroke={color} strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <Path d={KWIK_LOGO_SVG_PATH.lowerArmBottom} stroke={color} strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <Circle
        cx={KWIK_LOGO_SVG_PATH.notchCircle.cx}
        cy={KWIK_LOGO_SVG_PATH.notchCircle.cy}
        r={KWIK_LOGO_SVG_PATH.notchCircle.r}
        fill={bg}
      />
    </Svg>
  );
}

export function KwikButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  accessibilityHint,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  accessibilityHint?: string;
  style?: ViewStyle;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.btnPrimary,
        variant === 'secondary' && styles.btnSecondary,
        variant === 'danger' && styles.btnDanger,
        disabled && styles.btnDisabled,
        pressed && !disabled && { transform: [{ scale: 0.97 }], opacity: 0.92 },
        style,
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          variant === 'primary' && { color: LIGHT_THEME.actionInk },
          variant === 'secondary' && { color: LIGHT_THEME.ink },
          variant === 'danger' && { color: LIGHT_THEME.red },
          disabled && { color: LIGHT_THEME.disabledInk },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function StatusIcon({ kind, color }: { kind: 'tick' | 'clock' | 'stop' | 'help'; color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      {kind === 'tick' && <Path d="M5 13l4 4L19 7" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
      {kind === 'clock' && (
        <>
          <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={2} fill="none" />
          <Path d="M12 7v5l3 2" stroke={color} strokeWidth={2} strokeLinecap="round" fill="none" />
        </>
      )}
      {kind === 'stop' && (
        <>
          <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={2} fill="none" />
          <Path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke={color} strokeWidth={2} strokeLinecap="round" fill="none" />
        </>
      )}
      {kind === 'help' && (
        <>
          <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={2} fill="none" />
          <Path d="M9.5 9.5a2.5 2.5 0 114.2 1.8c-.9.8-1.7 1.2-1.7 2.2M12 17h.01" stroke={color} strokeWidth={2} strokeLinecap="round" fill="none" />
        </>
      )}
    </Svg>
  );
}

export function NonProdBanner() {
  return (
    <View style={styles.banner} accessibilityRole="text">
      <Text style={styles.bannerText}>Development build · isolated emulator · local test sink</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: TOUCH_TARGET_MIN,
    borderRadius: RADII.control,
    paddingHorizontal: SPACING.s16,
    paddingVertical: SPACING.s12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: {
    backgroundColor: LIGHT_THEME.action,
  },
  btnSecondary: {
    backgroundColor: LIGHT_THEME.surface,
    borderWidth: 1,
    borderColor: LIGHT_THEME.borderStrong,
  },
  btnDanger: {
    backgroundColor: LIGHT_THEME.redTint,
    borderWidth: 1,
    borderColor: LIGHT_THEME.red,
  },
  btnDisabled: {
    backgroundColor: LIGHT_THEME.disabledBg,
    borderColor: LIGHT_THEME.border,
  },
  buttonText: {
    fontSize: TYPE_SCALE.body,
    fontWeight: '600',
  },
  banner: {
    backgroundColor: LIGHT_THEME.amberTint,
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_THEME.border,
    paddingVertical: 6,
    paddingHorizontal: SPACING.s16,
  },
  bannerText: {
    color: LIGHT_THEME.amber,
    fontSize: TYPE_SCALE.caption,
    fontWeight: '600',
    textAlign: 'center',
  },
});
