import { Ionicons } from '@expo/vector-icons';
import { brand, defaultTierLimits } from '@minglo/config';
import type { MembershipPeriod, PaidTier } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, Chip, PressableScale, Screen, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { buy, restore, storeKey, storePackages } from '@/lib/billing';
import { PERIODS, manageUrl, matchPackages, optionFor } from '@/lib/billingCatalog';
import { QUOTA_KEY } from '@/lib/match';
import { MEMBERSHIP_KEY, useMembership } from '@/lib/membership';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

const TIERS: PaidTier[] = ['plus', 'gold', 'vip'];

/** Paywall: the store sells, RevenueCat validates, and the server decides the tier. */
export default function Subscription() {
  const { t, i18n } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
  const qc = useQueryClient();
  const userId = useSession((s) => s.user?.id ?? null);
  const membership = useMembership();
  const m = membership.data;
  const [selected, setSelected] = useState<PaidTier>('gold');
  const [period, setPeriod] = useState<MembershipPeriod>('monthly');
  const [busy, setBusy] = useState<'buy' | 'restore' | 'promo' | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);
  const [code, setCode] = useState('');

  const canBuy = Boolean(m?.purchases.available && storeKey() && userId);
  const products = useQuery({
    queryKey: ['billing', 'products'],
    queryFn: api.billing.products,
    enabled: canBuy,
    staleTime: 10 * 60_000,
  });
  const store = useQuery({
    queryKey: ['billing', 'store', userId],
    queryFn: () => storePackages(userId!),
    enabled: canBuy,
    staleTime: 10 * 60_000,
  });
  const options = matchPackages(store.data ?? [], products.data ?? []);
  const option = optionFor(options, selected, period);

  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.language, { dateStyle: 'medium' });

  const applied = (next: typeof m) => {
    if (!next) return;
    qc.setQueryData(MEMBERSHIP_KEY, next);
    void qc.invalidateQueries({ queryKey: QUOTA_KEY });
  };

  const onBuy = async () => {
    if (!option || !userId) return;
    setBusy('buy');
    setMessage(null);
    try {
      const next = await buy(userId, option.pkg);
      if (!next) return;
      applied(next);
      setMessage(
        next.tier === 'free'
          ? { text: t('membership.pending'), tone: 'success' }
          : {
              text: t('membership.purchased', { tier: brand.memberships[next.tier] }),
              tone: 'success',
            },
      );
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const onRestore = async () => {
    if (!userId) return;
    setBusy('restore');
    setMessage(null);
    try {
      const next = await restore(userId);
      applied(next);
      setMessage({
        text: next.tier === 'free' ? t('membership.nothingToRestore') : t('membership.restored'),
        tone: next.tier === 'free' ? 'danger' : 'success',
      });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const onRedeem = async () => {
    setBusy('promo');
    setMessage(null);
    try {
      const next = await api.billing.redeem(code.trim());
      applied(next);
      setCode('');
      setMessage({
        text: t('membership.promoApplied', {
          tier: next.tier === 'free' ? brand.memberships.free : brand.memberships[next.tier],
        }),
        tone: 'success',
      });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const features = (tier: PaidTier): string[] => {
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
    if (l.advancedPrivacy) list.push(t('membership.incognito'));
    if (l.profileCustomization) list.push(t('membership.customization'));
    return list;
  };

  const gradientFor = { plus: gradients.brand, gold: gradients.gold, vip: gradients.aurora };
  const active = m?.subscriptions.find((s) => s.status !== 'expired' && s.status !== 'refunded');

  return (
    <Screen scroll edges={['top', 'bottom']}>
      <ScreenHeader title={t('subscription.title')} close />
      <Text variant="body" tone="secondary" style={{ marginBottom: spacing.lg }}>
        {t('subscription.subtitle')}
      </Text>

      {m ? (
        <View
          style={[
            styles.status,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radii.lg,
              padding: spacing.md,
              marginBottom: spacing.lg,
            },
          ]}
          accessibilityRole="summary"
        >
          <Text variant="bodyStrong">
            {m.tier === 'free'
              ? t('membership.freePlan')
              : t('membership.current', { tier: brand.memberships[m.tier] })}
          </Text>
          {m.tier !== 'free' ? (
            <Text variant="footnote" tone="secondary">
              {m.expiresAt
                ? m.willRenew
                  ? t('membership.renews', { date: date(m.expiresAt) })
                  : t('membership.endsOn', { date: date(m.expiresAt) })
                : t('membership.noEnd')}
            </Text>
          ) : null}
          {active?.status === 'billing_issue' ? (
            <Text variant="footnote" tone="danger">
              {t('membership.billingIssue')}
            </Text>
          ) : null}
        </View>
      ) : null}

      <FormMessage text={message?.text ?? null} tone={message?.tone ?? 'danger'} />

      {TIERS.map((tier, i) => {
        const isSelected = selected === tier;
        const tierOption = optionFor(options, tier, period);
        return (
          <Animated.View key={tier} entering={FadeInDown.delay(i * 80).duration(400)}>
            <PressableScale
              onPress={() => setSelected(tier)}
              haptic="selection"
              scaleTo={0.98}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={brand.memberships[tier]}
              style={{
                borderRadius: radii.xl,
                borderColor: isSelected ? colors.accent : colors.border,
                borderWidth: isSelected ? 2 : StyleSheet.hairlineWidth,
                backgroundColor: colors.surface,
                marginBottom: spacing.lg,
                padding: spacing.xl,
              }}
            >
              <View style={styles.row}>
                <LinearGradient colors={gradientFor[tier]} style={styles.icon}>
                  <Ionicons
                    name={tier === 'vip' ? 'diamond' : tier === 'gold' ? 'star' : 'add-circle'}
                    size={18}
                    color="#fff"
                  />
                </LinearGradient>
                <Text variant="title3" style={{ marginStart: spacing.md, flex: 1 }}>
                  {brand.memberships[tier]}
                </Text>
                {tier === 'gold' ? (
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: colors.accentSoft, borderRadius: radii.pill },
                    ]}
                  >
                    <Text variant="caption" tone="accent">
                      {t('subscription.popular')}
                    </Text>
                  </View>
                ) : null}
              </View>
              {tierOption ? (
                <Text variant="bodyStrong" style={{ marginTop: spacing.sm }}>
                  {tierOption.price}
                  {tierOption.freeTrial ? ` · ${t('membership.trialIncluded')}` : ''}
                </Text>
              ) : null}
              <View style={{ marginTop: spacing.md, gap: 6 }}>
                {features(tier).map((f) => (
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

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: spacing.sm }}
        style={{ flexGrow: 0, marginBottom: spacing.lg }}
      >
        {PERIODS.map((p) => (
          <Chip
            key={p}
            label={t(`membership.periods.${p}`)}
            selected={period === p}
            onPress={() => setPeriod(p)}
          />
        ))}
      </ScrollView>

      <Text variant="caption" tone="muted" align="center" style={{ marginBottom: spacing.md }}>
        {canBuy ? t('subscription.pricingNote') : t('membership.unavailable')}
      </Text>
      {canBuy && store.isError ? (
        <Text variant="caption" tone="danger" align="center" style={{ marginBottom: spacing.md }}>
          {t('membership.storeUnavailable')}
        </Text>
      ) : null}
      <Button
        label={option ? `${t('membership.continue')} · ${option.price}` : t('membership.continue')}
        disabled={!canBuy || !option || busy !== null}
        loading={busy === 'buy'}
        onPress={() => void onBuy()}
      />
      <View
        style={[styles.row, { justifyContent: 'center', gap: spacing.md, marginTop: spacing.md }]}
      >
        <Button
          label={t('membership.restore')}
          variant="ghost"
          size="sm"
          fullWidth={false}
          disabled={!canBuy || busy !== null}
          loading={busy === 'restore'}
          onPress={() => void onRestore()}
        />
        {active && Platform.OS !== 'web' ? (
          <Button
            label={t('membership.manage')}
            variant="ghost"
            size="sm"
            fullWidth={false}
            onPress={() => void Linking.openURL(manageUrl(Platform.OS))}
          />
        ) : null}
      </View>
      <Text variant="caption" tone="muted" align="center" style={{ marginTop: spacing.md }}>
        {t('membership.autoRenewNote')}
      </Text>

      {m?.purchases.promoCodes ? (
        <View style={{ marginTop: spacing.xl, gap: spacing.sm }}>
          <TextField
            label={t('membership.promoTitle')}
            placeholder={t('membership.promoPlaceholder')}
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={32}
            icon="pricetag-outline"
          />
          <Button
            label={t('membership.promoApply')}
            variant="secondary"
            disabled={code.trim().length < 4 || busy !== null}
            loading={busy === 'promo'}
            onPress={() => void onRedeem()}
          />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  status: { borderWidth: StyleSheet.hairlineWidth, gap: 4 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  pill: { paddingHorizontal: 10, paddingVertical: 4 },
});
