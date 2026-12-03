import { BlurView } from 'expo-blur';
import { type ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

/** Translucent card with a subtle blur. Falls back to a tinted surface where blur is costly. */
export function GlassCard({
  children,
  style,
  intensity = 30,
}: {
  children: ReactNode;
  style?: ViewStyle;
  intensity?: number;
}) {
  const { colors, radii, scheme } = useTheme();
  return (
    <View style={[styles.wrap, { borderRadius: radii.lg, borderColor: colors.border }, style]}>
      <BlurView
        intensity={intensity}
        tint={scheme === 'dark' ? 'dark' : 'light'}
        style={StyleSheet.absoluteFill}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.surfaceGlass }]} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
});
