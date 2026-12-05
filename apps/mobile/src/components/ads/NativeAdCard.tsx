import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, View } from 'react-native';
import {
  NativeAd,
  NativeAdView,
  NativeAsset,
  NativeAssetType,
} from 'react-native-google-mobile-ads';
import { Text } from '@/components/ui';
import { adUnit, useAdState } from '@/lib/ads';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * A native ad styled like a feed card and always labelled "Ad". Renders
 * nothing until an ad loads, and nothing at all when ads are not ready.
 */
export function NativeAdCard() {
  const { t } = useTranslation();
  const { colors, radii, spacing } = useTheme();
  const ready = useAdState((s) => s.ready);
  const [ad, setAd] = useState<NativeAd | null>(null);

  useEffect(() => {
    const unit = adUnit('native');
    if (!ready || !unit) return;
    let alive = true;
    let loaded: NativeAd | null = null;
    NativeAd.createForAdRequest(unit)
      .then((a) => {
        loaded = a;
        if (alive) setAd(a);
        else a.destroy();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      loaded?.destroy();
    };
  }, [ready]);

  if (!ad) return null;
  return (
    <NativeAdView
      nativeAd={ad}
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: radii.lg,
          padding: spacing.lg,
          marginBottom: spacing.md,
        },
      ]}
    >
      <View style={styles.row}>
        {ad.icon ? (
          <NativeAsset assetType={NativeAssetType.ICON}>
            <Image source={{ uri: ad.icon.url }} style={styles.icon} />
          </NativeAsset>
        ) : null}
        <View style={styles.flex}>
          <NativeAsset assetType={NativeAssetType.HEADLINE}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {ad.headline}
            </Text>
          </NativeAsset>
          {ad.advertiser ? (
            <NativeAsset assetType={NativeAssetType.ADVERTISER}>
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {ad.advertiser}
              </Text>
            </NativeAsset>
          ) : null}
        </View>
        <View style={[styles.badge, { borderColor: colors.border }]}>
          <Text variant="caption" tone="muted">
            {t('ads.label')}
          </Text>
        </View>
      </View>
      <NativeAsset assetType={NativeAssetType.BODY}>
        <Text variant="body" tone="secondary" numberOfLines={3} style={{ marginTop: spacing.sm }}>
          {ad.body}
        </Text>
      </NativeAsset>
      <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
        <Text variant="bodyStrong" tone="link" style={{ marginTop: spacing.sm }}>
          {ad.callToAction}
        </Text>
      </NativeAsset>
    </NativeAdView>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  flex: { flex: 1 },
  icon: { width: 36, height: 36, borderRadius: 8 },
  badge: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
});
