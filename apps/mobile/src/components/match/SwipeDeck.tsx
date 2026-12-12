import { forwardRef, useCallback, useImperativeHandle, useState } from 'react';
import { I18nManager, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTranslation } from 'react-i18next';
import { Text } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { ProfileCard } from './ProfileCard';
import type { DeckCard } from './types';

export type SwipeDirection = 'left' | 'right' | 'up';

export interface SwipeDeckHandle {
  swipe: (direction: SwipeDirection) => void;
}

interface SwipeDeckProps {
  profiles: readonly DeckCard[];
  index: number;
  onSwiped: (profile: DeckCard, direction: SwipeDirection) => void;
  /** Opens the full profile of the top card. */
  onOpen?: (profile: DeckCard) => void;
}

/**
 * Swipe deck. Gesture tracking and animation run on the UI thread; only the
 * final decision crosses to JS. Only the top two cards are rendered.
 */
export const SwipeDeck = forwardRef<SwipeDeckHandle, SwipeDeckProps>(function SwipeDeck(
  { profiles, index, onSwiped, onOpen },
  ref,
) {
  const { width, height } = useWindowDimensions();
  const { colors, motion, radii } = useTheme();
  const { t } = useTranslation();
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const [busy, setBusy] = useState(false);
  const threshold = width * 0.28;

  const current = profiles[index];
  const next = profiles[index + 1];

  const finish = useCallback(
    (direction: SwipeDirection) => {
      if (!current) return;
      if (direction === 'right') haptics.success();
      else if (direction === 'up') haptics.press();
      else haptics.tap();
      onSwiped(current, direction);
      tx.value = 0;
      ty.value = 0;
      setBusy(false);
    },
    [current, onSwiped, tx, ty],
  );

  const fling = useCallback(
    (direction: SwipeDirection) => {
      if (busy || !current) return;
      setBusy(true);
      const duration = motion.duration.normal;
      if (direction === 'up') {
        ty.value = withTiming(-height, { duration }, () => scheduleOnRN(finish, direction));
      } else {
        tx.value = withTiming((direction === 'right' ? 1 : -1) * width * 1.5, { duration }, () =>
          scheduleOnRN(finish, direction),
        );
      }
    },
    [busy, current, finish, height, motion.duration.normal, tx, ty, width],
  );

  useImperativeHandle(ref, () => ({ swipe: fling }), [fling]);

  const pan = usePanGesture({
    onUpdate: (e) => {
      tx.value = e.translationX;
      ty.value = e.translationY;
    },
    onDeactivate: (e) => {
      const goRight = e.translationX > threshold || e.velocityX > 900;
      const goLeft = e.translationX < -threshold || e.velocityX < -900;
      const goUp = e.translationY < -threshold * 1.2 && Math.abs(e.translationX) < threshold;
      if (goUp) {
        ty.value = withTiming(-height, { duration: 220 }, () =>
          scheduleOnRN(finish, 'up' as SwipeDirection),
        );
      } else if (goRight || goLeft) {
        tx.value = withTiming((goRight ? 1 : -1) * width * 1.5, { duration: 220 }, () =>
          scheduleOnRN(finish, (goRight ? 'right' : 'left') as SwipeDirection),
        );
      } else {
        tx.value = withSpring(0, motion.spring.bouncy);
        ty.value = withSpring(0, motion.spring.bouncy);
      }
    },
  });

  const topStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      {
        rotate: `${interpolate(tx.value, [-width, 0, width], [-14, 0, 14], Extrapolation.CLAMP)}deg`,
      },
    ],
  }));
  const nextStyle = useAnimatedStyle(() => {
    const p = Math.min(1, (Math.abs(tx.value) + Math.abs(ty.value)) / threshold);
    return { transform: [{ scale: 0.94 + 0.06 * p }], opacity: 0.6 + 0.4 * p };
  });
  const likeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(tx.value, [0, threshold], [0, 1], Extrapolation.CLAMP),
  }));
  const nopeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(tx.value, [-threshold, 0], [1, 0], Extrapolation.CLAMP),
  }));
  const superStyle = useAnimatedStyle(() => ({
    opacity: interpolate(ty.value, [-threshold, 0], [1, 0], Extrapolation.CLAMP),
  }));

  if (!current) return null;

  return (
    <View style={styles.deck}>
      {next ? (
        <Animated.View key={next.id} style={[StyleSheet.absoluteFill, nextStyle]}>
          <ProfileCard profile={next} />
        </Animated.View>
      ) : null}
      <GestureDetector gesture={pan}>
        <Animated.View
          key={current.id}
          style={[StyleSheet.absoluteFill, topStyle]}
          accessibilityHint={t('match.swipeHint')}
        >
          <ProfileCard profile={current} onOpen={onOpen ? () => onOpen(current) : undefined} />
          <Animated.View
            style={[
              styles.stamp,
              styles.stampLeft,
              { borderColor: colors.like, borderRadius: radii.sm },
              likeStyle,
            ]}
          >
            <Text variant="title2" style={{ color: colors.like }}>
              {t('match.like')}
            </Text>
          </Animated.View>
          <Animated.View
            style={[
              styles.stamp,
              styles.stampRight,
              { borderColor: colors.pass, borderRadius: radii.sm },
              nopeStyle,
            ]}
          >
            <Text variant="title2" style={{ color: colors.pass }}>
              {t('match.nope')}
            </Text>
          </Animated.View>
          <Animated.View
            style={[
              styles.stamp,
              styles.stampCenter,
              { borderColor: colors.superLike, borderRadius: radii.sm },
              superStyle,
            ]}
          >
            <Text variant="title2" style={{ color: colors.superLike }}>
              {t('match.superLike')}
            </Text>
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

const styles = StyleSheet.create({
  deck: { flex: 1 },
  stamp: {
    position: 'absolute',
    top: 56,
    borderWidth: 3,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  // Swipes are physical (right = like in every language). React Native swaps
  // left/right in RTL, so pick the side that lands physically left or right.
  stampLeft: {
    ...(I18nManager.isRTL ? { right: 24 } : { left: 24 }),
    transform: [{ rotate: '-14deg' }],
  },
  stampRight: {
    ...(I18nManager.isRTL ? { left: 24 } : { right: 24 }),
    transform: [{ rotate: '14deg' }],
  },
  stampCenter: { alignSelf: 'center', top: undefined, bottom: 200 },
});
