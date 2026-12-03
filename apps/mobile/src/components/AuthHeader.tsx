import { router } from 'expo-router';
import { I18nManager, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { IconButton, Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export function AuthHeader({
  title,
  subtitle,
  step,
}: {
  title: string;
  subtitle?: string;
  step?: string;
}) {
  const { spacing } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={{ marginBottom: spacing.xxl, marginTop: spacing.sm }}>
      {router.canGoBack() ? (
        <IconButton
          icon={I18nManager.isRTL ? 'arrow-forward' : 'arrow-back'}
          accessibilityLabel={t('common.back')}
          onPress={() => router.back()}
        />
      ) : null}
      <Animated.View entering={FadeInDown.duration(360)} style={{ marginTop: spacing.xl }}>
        {step ? (
          <Text variant="overline" tone="accent" style={{ marginBottom: spacing.sm }}>
            {step}
          </Text>
        ) : null}
        <Text variant="title1">{title}</Text>
        {subtitle ? (
          <Text variant="body" tone="secondary" style={{ marginTop: spacing.sm }}>
            {subtitle}
          </Text>
        ) : null}
      </Animated.View>
    </View>
  );
}
