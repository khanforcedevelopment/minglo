import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassCard, Text } from '@/components/ui';
import { useGiftFeed } from '@/lib/coins';
import { GiftIcon } from './GiftIcon';

const SHOW_MS = 4000;

/** A short notice at the top of the screen when someone sends you a gift. */
export function GiftToast() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const received = useGiftFeed((s) => s.received);
  const clear = useGiftFeed((s) => s.showReceived);
  useEffect(() => {
    if (!received) return;
    const timer = setTimeout(() => clear(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [received, clear]);
  if (!received) return null;
  return (
    <View pointerEvents="none" style={[styles.layer, { top: insets.top + 8 }]}>
      <Animated.View key={received.id} entering={FadeInUp} exiting={FadeOutUp}>
        <GlassCard style={styles.card}>
          <GiftIcon animation={received.gift.animation} size={36} />
          <Text variant="callout" style={styles.flex} accessibilityLiveRegion="polite">
            {t('gifts.received', { name: received.sender.displayName, gift: received.gift.name })}
          </Text>
        </GlassCard>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 12, right: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  flex: { flex: 1 },
});
