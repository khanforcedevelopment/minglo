import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { TopBar } from '@/components/TopBar';
import { Button, Chip, EmptyState, LiveBadge, Screen, Text } from '@/components/ui';
import { useAppConfig } from '@/lib/api';
import { useTheme } from '@/theme/ThemeProvider';

const TABS = ['trending', 'nearby', 'new'] as const;

export default function LiveScreen() {
  const { t } = useTranslation();
  const { gradients, radii, spacing } = useTheme();
  const [tab, setTab] = useState<(typeof TABS)[number]>('trending');
  const config = useAppConfig();
  // Live is gated by the server-side feature flag (default OFF until moderation review).
  const liveEnabled = config.data?.features['live.enabled'] === true;

  return (
    <Screen scroll>
      <TopBar title={t('live.title')} right={<LiveBadge />} />
      <Animated.View entering={FadeInDown.duration(400)}>
        <LinearGradient
          colors={gradients.aurora}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, { borderRadius: radii.xl, padding: spacing.xl }]}
        >
          <View style={styles.heroIcon}>
            <Ionicons name="videocam" size={28} color="#fff" />
          </View>
          <Text variant="title2" tone="onBrand" style={{ marginTop: spacing.md }}>
            {t('live.title')}
          </Text>
          <Text
            variant="footnote"
            style={{
              color: 'rgba(255,255,255,0.82)',
              marginTop: spacing.xs,
              marginBottom: spacing.lg,
            }}
          >
            {liveEnabled ? t('brand.tagline') : t('live.disabled')}
          </Text>
          <Button
            label={t('live.goLive')}
            variant="secondary"
            icon="radio-outline"
            size="md"
            fullWidth={false}
            disabled={!liveEnabled}
          />
        </LinearGradient>
      </Animated.View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: spacing.sm }}
        style={{ marginVertical: spacing.xl, flexGrow: 0 }}
      >
        {TABS.map((k) => (
          <Chip key={k} label={t(`live.${k}`)} selected={tab === k} onPress={() => setTab(k)} />
        ))}
      </ScrollView>
      <EmptyState icon="radio-outline" title={t('live.emptyTitle')} body={t('live.emptyBody')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { overflow: 'hidden' },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
