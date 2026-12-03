import { Ionicons } from '@expo/vector-icons';
import { StyleSheet } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { PressableScale } from './PressableScale';

export interface IconButtonProps {
  icon: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  accessibilityLabel: string;
  size?: number;
  color?: string;
  background?: string;
  variant?: 'plain' | 'filled' | 'glass';
  disabled?: boolean;
}

export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  size = 44,
  color,
  background,
  variant = 'filled',
  disabled,
}: IconButtonProps) {
  const { colors } = useTheme();
  const bg =
    background ??
    (variant === 'filled'
      ? colors.surfaceElevated
      : variant === 'glass'
        ? colors.surfaceGlass
        : 'transparent');
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: bg,
          borderColor: colors.border,
          borderWidth: variant === 'glass' ? StyleSheet.hairlineWidth : 0,
        },
      ]}
    >
      <Ionicons name={icon} size={size * 0.48} color={color ?? colors.textPrimary} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
});
