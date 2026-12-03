import { Ionicons } from '@expo/vector-icons';
import { brand, defaultTierLimits } from '@minglo/config';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, PressableScale, Screen, Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

type Tier = 'plus' | 'gold' | 'vip';

export default function Subscription() {
  const { t } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
  const [selected, setSelected] = useState<Tier>('gold');

  const features = (tier: Tier): string[] => {
    const l = defaultTierLimits[tier];
    const list: string[] = [];
    if (l.dailyLikes === 'unlimited') list.push(t('subscription.unlimitedLikes'));
    if (l.canRewind) list.push(t('subscription.rewind'));
    if (l.advancedFilters) list.push(t('subscription.filters'));
    if (l.adFree) list.push(t('subscription.adFree'));
    if (l.canSeeWhoLikedYou) list.push(t('subscription.seeLikes'));
    if (l.dailySuperLikes > 1)
      list.push(t('subscription.superLikes', { count: l.dailySuperLikes }));
    if (l.monthlyBoosts > 0) list.push(t('subscription.boosts', { count: l.monthlyBoosts }));
    if (l.priorityDiscovery) list.push(t('subscription.priority'));
    return list;
  };

  const tiers: { key: Tier; colors: readonly [string, string, ...string[]] }[] = [
    { key: 'plus', colors: gradients.brand },
    { key: 'gold', colors: gradients.gold },
    { key: 'vip', colors: gradients.aurora },
  ];

  return (
    <Screen scroll edges={['top', 'bottom']}>
      <ScreenHeader title={t('subscription.title')} close />
      <Text variant="body" tone="secondary" style={{ marginBottom: spacing.xl }}>
        {t('subscription.subtitle')}
      </Text>
      {tiers.map((tier, i) => {
        const active = selected === tier.key;
        return (
          <Animated.View key={tier.key} entering={FadeInDown.delay(i * 80).duration(400)}>
            <PressableScale
              onPress={() => setSelected(tier.key)}
              haptic="selection"
              scaleTo={0.98}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={brand.memberships[tier.key]}
              style={[
                styles.card,
                {
                  borderRadius: radii.xl,
                  borderColor: active ? colors.accent : colors.border,
                  borderWidth: active ? 2 : StyleSheet.hairlineWidth,
                  backgroundColor: colors.surface,
                  marginBottom: spacing.lg,
                  padding: spacing.xl,
                },
              ]}
            >
              <View style={styles.row}>
                <LinearGradient colors={tier.colors} style={styles.icon}>
                  <Ionicons
                    name={
                      tier.key === 'vip' ? 'diamond' : tier.key === 'gold' ? 'star' : 'add-circle'
                    }
                    size={18}
                    color="#fff"
                  />
                </LinearGradient>
                <Text variant="title3" style={{ marginStart: spacing.md, flex: 1 }}>
                  {brand.memberships[tier.key]}
                </Text>
                {tier.key === 'gold' ? (
                  <View
                    style={[
                      styles.popular,
                      { backgroundColor: colors.accentSoft, borderRadius: radii.pill },
                    ]}
                  >
                    <Text variant="caption" tone="accent">
                      {t('subscription.popular')}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View style={{ marginTop: spacing.md, gap: 6 }}>
                {features(tier.key).map((f) => (
                  <View key={f} style={styles.row}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                    <Text variant="footnote" tone="secondary" style={{ marginStart: 8 }}>
                      {f}
                    </Text>
                  </View>
                ))}
              </View>
            </PressableScale>
          </Animated.View>
        );
      })}
      <Text variant="caption" tone="muted" align="center" style={{ marginVertical: spacing.lg }}>
        {t('subscription.pricingNote')}
      </Text>
      <Button label={t('subscription.cta')} disabled />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {},
  row: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  popular: { paddingHorizontal: 10, paddingVertical: 4 },
});
