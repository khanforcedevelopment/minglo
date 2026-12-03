import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

export interface AvatarProps {
  name: string;
  size?: number;
  colors?: readonly [string, string, ...string[]];
  online?: boolean;
  ring?: boolean;
}

/** Initials avatar. Real photos arrive with Phase 3 media uploads. */
export function Avatar({ name, size = 56, colors: gradient, online, ring }: AvatarProps) {
  const theme = useTheme();
  const initials = name
    .split(/\s+/)
    .filter((p) => /\p{L}/u.test(p))
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  const inner = (
    <LinearGradient
      colors={gradient ?? theme.gradients.brand}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.center, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Text variant={size > 64 ? 'title2' : 'bodyStrong'} tone="onBrand">
        {initials}
      </Text>
    </LinearGradient>
  );
  return (
    <View accessibilityLabel={name}>
      {ring ? (
        <LinearGradient
          colors={theme.gradients.brandVivid}
          style={{ padding: 2.5, borderRadius: size }}
        >
          <View
            style={{ padding: 2, borderRadius: size, backgroundColor: theme.colors.background }}
          >
            {inner}
          </View>
        </LinearGradient>
      ) : (
        inner
      )}
      {online ? (
        <View
          style={[
            styles.online,
            {
              width: size * 0.26,
              height: size * 0.26,
              borderRadius: size,
              backgroundColor: theme.colors.success,
              borderColor: theme.colors.background,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  online: { position: 'absolute', bottom: 2, end: 2, borderWidth: 2 },
});
