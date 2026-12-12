import type { CoinLedgerEntry, GiftTransaction } from '@minglo/types';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GiftIcon } from '@/components/gifts/GiftIcon';
import { Button, Chip, PreviewBanner, Screen, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { buyCoins, coinProducts, storeKey } from '@/lib/billing';
import { COINS_KEY, WALLET_KEY, newSpendKey, useGiftCatalog, useWallet } from '@/lib/coins';
import { QUOTA_KEY } from '@/lib/match';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTime, formatNumber } from '@/lib/format';

type Tab = 'activity' | 'received' | 'sent';
type Busy = string | null;

function Coin({ size }: { size: number }) {
  const { gradients } = useTheme();
  return (
    <LinearGradient
      colors={gradients.gold}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text variant={size > 32 ? 'bodyStrong' : 'caption'} style={{ color: '#3B2A00' }}>
        M
      </Text>
    </LinearGradient>
  );
}

/**
 * Minglo Coins: the balance and history come from the server's ledger. Coins
 * are bought through the store and credited only after RevenueCat confirms the
 * purchase. They cannot be transferred, withdrawn or exchanged for money.
 */
export default function Wallet() {
  const { t, i18n } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
  const qc = useQueryClient();
  const userId = useSession((s) => s.user?.id ?? null);
  const wallet = useWallet();
  const w = wallet.data;
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);
  const [tab, setTab] = useState<Tab>('activity');
  const spendKeys = useRef<Record<string, string>>({});

  const canBuy = Boolean(w?.purchases.available && storeKey() && userId);
  const packages = useQuery({
    queryKey: [...COINS_KEY, 'packages'],
    queryFn: api.coins.packages,
    enabled: Boolean(w),
    staleTime: 10 * 60_000,
  });
  const products = useQuery({
    queryKey: [...COINS_KEY, 'store', userId, (packages.data ?? []).map((p) => p.productId)],
    queryFn: () =>
      coinProducts(
        userId!,
        (packages.data ?? []).map((p) => p.productId),
      ),
    enabled: canBuy && (packages.data?.length ?? 0) > 0,
    staleTime: 10 * 60_000,
  });
  const catalog = useGiftCatalog(Boolean(w));

  const activity = useInfiniteQuery({
    queryKey: [...COINS_KEY, 'history'],
    queryFn: ({ pageParam }) => api.coins.history({ cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(w) && tab === 'activity',
  });
  const gifts = useInfiniteQuery({
    queryKey: ['gifts', 'history', tab],
    queryFn: ({ pageParam }) =>
      api.gifts.history({ direction: tab === 'sent' ? 'sent' : 'received', cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(w) && tab !== 'activity',
  });

  const updated = (next: typeof w | null) => {
    if (next) qc.setQueryData(WALLET_KEY, next);
    void qc.invalidateQueries({ queryKey: [...COINS_KEY, 'history'] });
  };

  const run = async (id: string, action: () => Promise<string | null>) => {
    setBusy(id);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ text, tone: 'success' });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
      void wallet.refetch();
    } finally {
      setBusy(null);
    }
  };

  const onBuy = (productId: string, coins: number) =>
    run(productId, async () => {
      const product = products.data?.get(productId);
      if (!product || !userId) return null;
      const before = w?.balance ?? 0;
      const next = await buyCoins(userId, product);
      if (!next) return null;
      updated(next);
      return next.balance > before ? t('coins.purchased', { count: coins }) : t('coins.pending');
    });

  // A spend keeps its key until it succeeds, so a retry is never charged twice.
  const keyFor = (action: string) => (spendKeys.current[action] ??= newSpendKey());
  const spent = (action: string) => {
    delete spendKeys.current[action];
    void qc.invalidateQueries({ queryKey: QUOTA_KEY });
  };

  const onBoost = () =>
    run('boost', async () => {
      const next = await api.coins.boost(keyFor('boost'));
      spent('boost');
      updated(next);
      return t('coins.boostStarted');
    });

  const onSuperLike = () =>
    run('superLike', async () => {
      const next = await api.coins.superLikes(keyFor('superLike'), 1);
      spent('superLike');
      updated(next);
      return t('coins.superLikeAdded');
    });

  const date = (iso: string) => formatDateTime(iso, i18n.language);

  const ledgerRow = (e: CoinLedgerEntry) => (
    <View key={e.id} style={[styles.row, { paddingVertical: spacing.sm, gap: spacing.md }]}>
      <View style={styles.flex}>
        <Text variant="body">{t(`coins.kinds.${e.kind}`)}</Text>
        <Text variant="caption" tone="muted">
          {date(e.createdAt)}
        </Text>
      </View>
      <Text variant="bodyStrong" tone={e.delta > 0 ? 'success' : 'primary'}>
        {e.delta > 0 ? `+${e.delta}` : String(e.delta)}
      </Text>
    </View>
  );

  const giftRow = (g: GiftTransaction) => (
    <View key={g.id} style={[styles.row, { paddingVertical: spacing.sm, gap: spacing.md }]}>
      <GiftIcon animation={g.gift.animation} size={36} />
      <View style={styles.flex}>
        <Text variant="body" numberOfLines={1}>
          {tab === 'sent'
            ? t('gifts.historySent', { gift: g.gift.name, name: g.recipient.displayName })
            : t('gifts.historyReceived', { gift: g.gift.name, name: g.sender.displayName })}
        </Text>
        <Text variant="caption" tone="muted">
          {date(g.createdAt)}
        </Text>
      </View>
      <Text variant="caption" tone="muted">
        {g.coins}
      </Text>
    </View>
  );

  const list = tab === 'activity' ? activity : gifts;
  const ledger = activity.data?.pages.flatMap((p) => p.items) ?? [];
  const giftItems = gifts.data?.pages.flatMap((p) => p.items) ?? [];
  const empty = tab === 'activity' ? ledger.length === 0 : giftItems.length === 0;
  const frozen = w?.frozen === true;

  return (
    <Screen scroll>
      <ScreenHeader title={t('wallet.title')} />
      <LinearGradient
        colors={gradients.aurora}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.balance, { borderRadius: radii.xl, padding: spacing.xl }]}
      >
        <Text variant="overline" style={{ color: 'rgba(255,255,255,0.75)' }}>
          {t('wallet.balance')}
        </Text>
        <View style={[styles.row, { marginTop: spacing.sm }]}>
          <Coin size={40} />
          <Text
            variant="display"
            tone="onBrand"
            style={{ marginStart: spacing.md }}
            accessibilityLabel={t('coins.balanceLabel', { count: w?.balance ?? 0 })}
          >
            {w ? formatNumber(w.balance, i18n.language) : '—'}
          </Text>
        </View>
        {w && w.superLikeCredits > 0 ? (
          <Text variant="caption" style={{ color: '#fff', marginTop: spacing.sm }}>
            {t('coins.superLikeCredits', { count: w.superLikeCredits })}
          </Text>
        ) : null}
        <Text variant="caption" style={{ color: 'rgba(255,255,255,0.75)', marginTop: spacing.sm }}>
          {t('wallet.noCashout')}
        </Text>
      </LinearGradient>

      <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
        {frozen ? <FormMessage text={t('coins.frozen')} tone="danger" /> : null}
        <FormMessage text={message?.text ?? null} tone={message?.tone ?? 'danger'} />
      </View>

      <Text
        variant="overline"
        tone="muted"
        style={{ marginTop: spacing.lg, marginBottom: spacing.md }}
      >
        {t('wallet.packages')}
      </Text>
      {!canBuy ? (
        <View style={{ marginBottom: spacing.md }}>
          <PreviewBanner text={t('coins.purchasesUnavailable')} />
        </View>
      ) : null}
      {(packages.data ?? []).map((p) => {
        const product = products.data?.get(p.productId);
        return (
          <View
            key={p.id}
            style={[
              styles.card,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: radii.lg,
                padding: spacing.lg,
                marginBottom: spacing.sm,
              },
            ]}
          >
            <Coin size={30} />
            <View style={[styles.flex, { marginStart: spacing.md }]}>
              <Text variant="bodyStrong">{t('wallet.coins', { count: p.coins })}</Text>
              {p.bonusCoins > 0 ? (
                <Text variant="caption" tone="accent">
                  {t('coins.bonus', { count: p.bonusCoins })}
                </Text>
              ) : null}
            </View>
            <Button
              label={product ? product.priceString : t('wallet.buy')}
              size="sm"
              variant="outline"
              fullWidth={false}
              loading={busy === p.productId}
              disabled={!product || busy !== null}
              onPress={() => void onBuy(p.productId, p.coins + p.bonusCoins)}
            />
          </View>
        );
      })}
      {canBuy ? (
        <Text variant="caption" tone="muted" style={{ marginTop: spacing.xs }}>
          {t('coins.storeNote')}
        </Text>
      ) : null}

      <Text
        variant="overline"
        tone="muted"
        style={{ marginTop: spacing.xl, marginBottom: spacing.md }}
      >
        {t('coins.useTitle')}
      </Text>
      <View style={{ gap: spacing.sm }}>
        <Button
          label={t('coins.buyBoost', { count: w?.prices.boost ?? 0 })}
          variant="outline"
          icon="flash"
          loading={busy === 'boost'}
          disabled={
            !w?.purchases.available ||
            frozen ||
            busy !== null ||
            (w?.balance ?? 0) < (w?.prices.boost ?? 0)
          }
          onPress={() => void onBoost()}
        />
        <Button
          label={t('coins.buySuperLike', { count: w?.prices.superLike ?? 0 })}
          variant="outline"
          icon="star"
          loading={busy === 'superLike'}
          disabled={
            !w?.purchases.available ||
            frozen ||
            busy !== null ||
            (w?.balance ?? 0) < (w?.prices.superLike ?? 0)
          }
          onPress={() => void onSuperLike()}
        />
        <Text variant="caption" tone="muted">
          {t('coins.customizationSoon')}
        </Text>
      </View>

      <Text
        variant="overline"
        tone="muted"
        style={{ marginTop: spacing.xl, marginBottom: spacing.md }}
      >
        {t('wallet.gifts')}
      </Text>
      {w && !w.gifts.available ? (
        <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>
          {t('gifts.unavailable')}
        </Text>
      ) : null}
      <View style={styles.grid}>
        {(catalog.data ?? []).map((g) => (
          <View
            key={g.id}
            style={[
              styles.gift,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <GiftIcon animation={g.animation} />
            <Text variant="caption" style={{ marginTop: 6 }} numberOfLines={1}>
              {g.name}
            </Text>
            <Text variant="caption" tone="muted">
              {g.coins}
            </Text>
          </View>
        ))}
      </View>

      <View style={[styles.row, { marginTop: spacing.xl, gap: spacing.sm, flexWrap: 'wrap' }]}>
        {(['activity', 'received', 'sent'] as const).map((k) => (
          <Chip
            key={k}
            label={t(`coins.tabs.${k}`)}
            selected={tab === k}
            onPress={() => setTab(k)}
          />
        ))}
      </View>
      <View style={{ marginTop: spacing.md }}>
        {tab === 'activity' ? ledger.map(ledgerRow) : giftItems.map(giftRow)}
        {!list.isLoading && empty ? (
          <Text variant="footnote" tone="secondary">
            {t(tab === 'activity' ? 'coins.noActivity' : 'gifts.none')}
          </Text>
        ) : null}
        {list.hasNextPage ? (
          <Button
            label={t('coins.loadMore')}
            variant="ghost"
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  balance: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  card: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gift: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
