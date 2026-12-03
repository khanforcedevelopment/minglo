import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Button, Screen, Text, Wordmark } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export default function Welcome() {
  const { t } = useTranslation();
  const { gradients, spacing, radii } = useTheme();

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={[styles.top, { paddingTop: spacing.xl }]}>
        <Wordmark size={26} />
      </View>
      <Animated.View entering={FadeInDown.duration(500)} style={styles.hero}>
        <LinearGradient
          colors={gradients.aurora}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.collage, { borderRadius: radii.xxl }]}
        >
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={[
                styles.tile,
                {
                  borderRadius: radii.lg,
                  transform: [
                    { rotate: `${(i - 1) * 9}deg` },
                    { translateX: (i - 1) * 64 },
                    { translateY: i === 1 ? -14 : 8 },
                  ],
                  zIndex: i === 1 ? 2 : 1,
                },
              ]}
            >
              <LinearGradient
                colors={
                  i === 1
                    ? gradients.brandVivid
                    : ['rgba(255,255,255,0.22)', 'rgba(255,255,255,0.06)']
                }
                style={[StyleSheet.absoluteFill, { borderRadius: radii.lg }]}
              />
            </View>
          ))}
        </LinearGradient>
        <Text variant="title1" align="center" style={{ marginTop: spacing.xxl }}>
          {t('welcome.title')}
        </Text>
        <Text variant="callout" tone="secondary" align="center" style={{ marginTop: spacing.sm }}>
          {t('brand.tagline')}
        </Text>
      </Animated.View>
      <Animated.View
        entering={FadeInDown.delay(150).duration(500)}
        style={{ gap: spacing.md, paddingBottom: spacing.lg }}
      >
        <Button
          label={t('welcome.createAccount')}
          onPress={() => router.push('/(auth)/register')}
          testID="welcome-create"
        />
        <Button
          label={t('welcome.continueWithPhone')}
          variant="secondary"
          icon="call-outline"
          onPress={() => router.push('/(auth)/verify-otp')}
        />
        <View style={styles.socialRow}>
          <View style={styles.flex}>
            <Button
              label="Google"
              variant="outline"
              icon="logo-google"
              size="md"
              disabled
              accessibilityHint={t('common.comingSoon')}
            />
          </View>
          {Platform.OS === 'ios' ? (
            <View style={styles.flex}>
              <Button
                label="Apple"
                variant="outline"
                icon="logo-apple"
                size="md"
                disabled
                accessibilityHint={t('common.comingSoon')}
              />
            </View>
          ) : null}
        </View>
        <Button
          label={t('welcome.haveAccount')}
          variant="ghost"
          size="md"
          onPress={() => router.push('/(auth)/login')}
        />
        <Text variant="caption" tone="muted" align="center">
          {t('welcome.legal')}
        </Text>
      </Animated.View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'center' },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  collage: {
    width: '100%',
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tile: {
    position: 'absolute',
    width: 110,
    height: 150,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  socialRow: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
});
