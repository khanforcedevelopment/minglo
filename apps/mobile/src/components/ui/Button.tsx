import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'md' | 'lg' | 'sm';
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityHint?: string;
  testID?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'lg',
  icon,
  loading,
  disabled,
  fullWidth = true,
  accessibilityHint,
  testID,
}: ButtonProps) {
  const { colors, gradients, radii, spacing } = useTheme();
  const height = size === 'lg' ? 56 : size === 'md' ? 48 : 38;
  const textTone =
    variant === 'primary' || variant === 'danger'
      ? 'onBrand'
      : variant === 'ghost'
        ? 'link'
        : 'primary';
  const iconColor =
    textTone === 'onBrand'
      ? colors.textOnBrand
      : textTone === 'link'
        ? colors.textLink
        : colors.textPrimary;

  const content = (
    <View
      style={[styles.row, { height, paddingHorizontal: size === 'sm' ? spacing.md : spacing.xl }]}
    >
      {loading ? (
        <ActivityIndicator color={iconColor} />
      ) : (
        <>
          {icon ? (
            <Ionicons
              name={icon}
              size={size === 'sm' ? 16 : 20}
              color={iconColor}
              style={{ marginEnd: spacing.sm }}
            />
          ) : null}
          <Text
            variant={size === 'sm' ? 'caption' : 'bodyStrong'}
            tone={textTone}
            numberOfLines={1}
          >
            {label}
          </Text>
        </>
      )}
    </View>
  );

  const shape = { borderRadius: radii.pill, overflow: 'hidden' as const };

  return (
    <PressableScale
      testID={testID}
      onPress={onPress}
      disabled={disabled || loading}
      haptic={variant === 'primary' ? 'press' : 'tap'}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={[shape, fullWidth ? styles.full : null]}
    >
      {variant === 'primary' ? (
        <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}>
          {content}
        </LinearGradient>
      ) : (
        <View
          style={{
            backgroundColor:
              variant === 'secondary'
                ? colors.surfaceElevated
                : variant === 'danger'
                  ? colors.danger
                  : 'transparent',
            borderWidth: variant === 'outline' ? 1.5 : 0,
            borderColor: colors.borderStrong,
            borderRadius: radii.pill,
          }}
        >
          {content}
        </View>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  full: { alignSelf: 'stretch' },
});
