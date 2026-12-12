import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

export function VerifiedBadge({ size = 18 }: { size?: number }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Ionicons
      name="checkmark-circle"
      size={size}
      color={colors.superLike}
      accessibilityLabel={t('common.verifiedLabel')}
    />
  );
}

export function LiveBadge() {
  const { gradients, radii, spacing } = useTheme();
  const { t } = useTranslation();
  return (
    <LinearGradient
      colors={gradients.live}
      style={[styles.row, { borderRadius: radii.xs, paddingHorizontal: spacing.sm, height: 22 }]}
    >
      <View style={styles.dot} />
      <Text variant="overline" tone="onBrand">
        {t('common.liveLabel')}
      </Text>
    </LinearGradient>
  );
}

/** Marks UI that shows synthetic development data so it is never mistaken for real users. */
export function SyntheticBadge() {
  const { radii, spacing } = useTheme();
  const { t } = useTranslation();
  // Fixed dark pill + amber text so the label stays legible on photos and in both themes.
  const amber = '#FBBF24';
  return (
    <View
      style={[
        styles.row,
        {
          backgroundColor: 'rgba(7,6,11,0.78)',
          borderRadius: radii.xs,
          paddingHorizontal: spacing.sm,
          height: 22,
          borderColor: amber,
          borderWidth: StyleSheet.hairlineWidth,
        },
      ]}
      accessibilityLabel={t('dev.synthetic')}
    >
      <Ionicons name="flask-outline" size={12} color={amber} style={{ marginEnd: 4 }} />
      <Text variant="caption" style={{ color: amber }}>
        {t('dev.synthetic')}
      </Text>
    </View>
  );
}

export function PreviewBanner({ text }: { text: string }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <View
      accessibilityRole="text"
      style={[
        styles.banner,
        {
          backgroundColor: colors.primarySoft,
          borderRadius: radii.md,
          padding: spacing.md,
          marginBottom: spacing.md,
        },
      ]}
    >
      <Ionicons name="information-circle-outline" size={18} color={colors.textLink} />
      <Text variant="caption" tone="secondary" style={{ flex: 1, marginStart: spacing.sm }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff', marginEnd: 5 },
  banner: { flexDirection: 'row', alignItems: 'center' },
});
