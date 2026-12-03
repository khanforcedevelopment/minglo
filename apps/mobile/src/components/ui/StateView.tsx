import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useTheme } from '@/theme/ThemeProvider';
import { Button } from './Button';
import { Text } from './Text';

export interface StateViewProps {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'brand' | 'danger' | 'muted';
}

/** Shared layout for empty, error and offline states. */
export function StateView({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  tone = 'brand',
}: StateViewProps) {
  const { colors, gradients, spacing } = useTheme();
  const ring =
    tone === 'danger'
      ? ([colors.danger, colors.accent] as const)
      : tone === 'muted'
        ? ([colors.borderStrong, colors.border] as const)
        : gradients.brand;
  return (
    <Animated.View
      entering={FadeInDown.duration(380)}
      style={[styles.wrap, { padding: spacing.xxl }]}
      accessibilityRole="summary"
    >
      <LinearGradient colors={ring} style={styles.ring} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={[styles.inner, { backgroundColor: colors.background }]}>
          <Ionicons
            name={icon}
            size={34}
            color={tone === 'danger' ? colors.danger : colors.accent}
          />
        </View>
      </LinearGradient>
      <Text variant="title3" align="center" style={{ marginTop: spacing.xl }}>
        {title}
      </Text>
      {body ? (
        <Text
          variant="body"
          tone="secondary"
          align="center"
          style={{ marginTop: spacing.sm, maxWidth: 320 }}
        >
          {body}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <View style={{ marginTop: spacing.xl, minWidth: 200 }}>
          <Button label={actionLabel} onPress={onAction} size="md" />
        </View>
      ) : null}
    </Animated.View>
  );
}

export function EmptyState(props: Omit<StateViewProps, 'tone'>) {
  return <StateView {...props} tone="brand" />;
}

export function ErrorState(
  props: Omit<StateViewProps, 'tone' | 'icon'> & { icon?: StateViewProps['icon'] },
) {
  return <StateView icon="alert-circle-outline" {...props} tone="danger" />;
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', flex: 1 },
  ring: { width: 92, height: 92, borderRadius: 46, padding: 2 },
  inner: { flex: 1, borderRadius: 46, alignItems: 'center', justifyContent: 'center' },
});
