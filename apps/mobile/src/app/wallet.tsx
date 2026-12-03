import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, PreviewBanner, Screen, Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Default catalog shown for design preview; the live catalog is admin-managed (Phase 11). */
const PACKAGES = [100, 500, 1000, 5000, 10000];
const GIFTS: { name: string; icon: keyof typeof Ionicons.glyphMap; coins: number }[] = [
  { name: 'Rose', icon: 'rose', coins: 10 },
  { name: 'Heart', icon: 'heart', coins: 20 },
  { name: 'Teddy Bear', icon: 'happy', coins: 50 },
  { name: 'Crown', icon: 'ribbon', coins: 200 },
  { name: 'Diamond', icon: 'diamond', coins: 500 },
  { name: 'Luxury Car', icon: 'car-sport', coins: 2000 },
  { name: 'Private Jet', icon: 'airplane', coins: 5000 },
  { name: 'Galaxy', icon: 'planet', coins: 10000 },
];

export default function Wallet() {
  const { t } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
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
          <LinearGradient colors={gradients.gold} style={styles.coin}>
            <Text variant="bodyStrong" style={{ color: '#3B2A00' }}>
              M
            </Text>
          </LinearGradient>
          <Text variant="display" tone="onBrand" style={{ marginStart: spacing.md }}>
            0
          </Text>
        </View>
        <Text variant="caption" style={{ color: 'rgba(255,255,255,0.75)', marginTop: spacing.sm }}>
          {t('wallet.noCashout')}
        </Text>
      </LinearGradient>

      <View style={{ marginTop: spacing.xl }}>
        <PreviewBanner text={t('wallet.purchasesDisabled')} />
      </View>

      <Text
        variant="overline"
        tone="muted"
        style={{ marginTop: spacing.lg, marginBottom: spacing.md }}
      >
        {t('wallet.packages')}
      </Text>
      {PACKAGES.map((amount) => (
        <View
          key={amount}
          style={[
            styles.pkg,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radii.lg,
              padding: spacing.lg,
              marginBottom: spacing.sm,
            },
          ]}
        >
          <LinearGradient colors={gradients.gold} style={styles.coinSm}>
            <Text variant="caption" style={{ color: '#3B2A00' }}>
              M
            </Text>
          </LinearGradient>
          <Text variant="bodyStrong" style={{ flex: 1, marginStart: spacing.md }}>
            {t('wallet.coins', { count: amount })}
          </Text>
          <Button label={t('wallet.buy')} size="sm" variant="outline" fullWidth={false} disabled />
        </View>
      ))}

      <Text
        variant="overline"
        tone="muted"
        style={{ marginTop: spacing.xl, marginBottom: spacing.md }}
      >
        {t('wallet.gifts')}
      </Text>
      <View style={styles.grid}>
        {GIFTS.map((g) => (
          <View
            key={g.name}
            style={[
              styles.gift,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <LinearGradient colors={gradients.brandVivid} style={styles.giftIcon}>
              <Ionicons name={g.icon} size={22} color="#fff" />
            </LinearGradient>
            <Text variant="caption" style={{ marginTop: 6 }} numberOfLines={1}>
              {g.name}
            </Text>
            <Text variant="caption" tone="muted">
              {g.coins}
            </Text>
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  balance: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center' },
  coin: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  coinSm: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pkg: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gift: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  giftIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
