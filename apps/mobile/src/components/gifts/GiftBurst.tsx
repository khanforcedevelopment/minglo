import type { LiveGiftEvent } from '@minglo/types';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '@/components/ui';
import { burstSize, useGiftFeed } from '@/lib/coins';
import { GiftIcon } from './GiftIcon';

const DURATION = { small: 1800, medium: 2600, large: 3600 } as const;
const ICON = { small: 56, medium: 80, large: 120 } as const;

function Burst({ gift, onDone }: { gift: LiveGiftEvent; onDone: () => void }) {
  const { t } = useTranslation();
  const size = burstSize(gift.coins);
  const p = useSharedValue(0);
  useEffect(() => {
    const ms = DURATION[size];
    p.set(
      withSequence(
        withTiming(1, { duration: 350, easing: Easing.out(Easing.back(2)) }),
        withTiming(1, { duration: ms - 700 }),
        withTiming(2, { duration: 350 }),
      ),
    );
    const timer = setTimeout(onDone, ms + 50);
    return () => clearTimeout(timer);
  }, [p, size, onDone]);
  const style = useAnimatedStyle(() => {
    const v = p.get();
    return {
      opacity: v <= 1 ? v : 2 - v,
      transform: [{ scale: v <= 1 ? 0.4 + 0.6 * v : 1 + 0.2 * (v - 1) }],
    };
  });
  return (
    <Animated.View style={[styles.burst, style]} accessibilityLiveRegion="polite">
      <GiftIcon animation={gift.animation} size={ICON[size]} />
      <View style={styles.label}>
        <Text variant="bodyStrong" tone="onBrand" numberOfLines={1}>
          {t('gifts.liveSent', { name: gift.senderName })}
        </Text>
      </View>
    </Animated.View>
  );
}

/** Plays live-room gifts one after another over the video. */
export function GiftBurst() {
  const current = useGiftFeed((s) => s.bursts[0] ?? null);
  const shift = useGiftFeed((s) => s.shiftBurst);
  if (!current) return null;
  return (
    <View pointerEvents="none" style={styles.layer}>
      <Burst key={current.seq} gift={current.gift} onDone={shift} />
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  burst: { alignItems: 'center', gap: 10 },
  label: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    maxWidth: 260,
  },
});
