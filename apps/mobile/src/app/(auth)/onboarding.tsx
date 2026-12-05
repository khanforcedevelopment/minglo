import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { Button, Screen, Text } from '@/components/ui';
import { analytics } from '@/lib/growth';
import { usePreferences } from '@/stores/preferences';
import { useTheme } from '@/theme/ThemeProvider';

type ViewToken = { index?: number | null };

const SLIDES = [
  {
    key: '1',
    icon: 'heart' as const,
    title: 'onboarding.slide1Title',
    body: 'onboarding.slide1Body',
  },
  {
    key: '2',
    icon: 'compass' as const,
    title: 'onboarding.slide2Title',
    body: 'onboarding.slide2Body',
  },
  {
    key: '3',
    icon: 'radio' as const,
    title: 'onboarding.slide3Title',
    body: 'onboarding.slide3Body',
  },
];

function Dot({ active }: { active: boolean }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => ({
    width: withSpring(active ? 26 : 8),
    opacity: withSpring(active ? 1 : 0.4),
  }));
  return (
    <Animated.View
      style={[styles.dot, { backgroundColor: active ? colors.accent : colors.textMuted }, style]}
    />
  );
}

export default function Onboarding() {
  const { width } = useWindowDimensions();
  const { t } = useTranslation();
  const { gradients, spacing, radii } = useTheme();
  const [index, setIndex] = useState(0);
  const list = useRef<FlatList<(typeof SLIDES)[number]>>(null);
  const complete = usePreferences((s) => s.completeOnboarding);

  useEffect(() => {
    analytics.track('onboarding.started');
  }, []);
  useEffect(() => {
    analytics.track('onboarding.step_viewed', { step: index });
  }, [index]);

  const finish = () => {
    analytics.track('onboarding.completed', { lastStep: index });
    void analytics.flush();
    complete();
    router.replace('/(auth)/welcome');
  };

  // FlatList requires a stable callback identity for onViewableItemsChanged.
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems[0];
    if (first?.index != null) setIndex(first.index);
  });

  const isLast = index === SLIDES.length - 1;

  return (
    <Screen padded={false} edges={['top', 'bottom']}>
      <View style={[styles.header, { paddingHorizontal: spacing.xl }]}>
        <View />
        {!isLast ? (
          <Text variant="bodyStrong" tone="secondary" onPress={finish} accessibilityRole="button">
            {t('common.skip')}
          </Text>
        ) : null}
      </View>
      <FlatList
        ref={list}
        data={SLIDES}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(s) => s.key}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ viewAreaCoveragePercentThreshold: 60 }}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width, paddingHorizontal: spacing.xxl }]}>
            <LinearGradient
              colors={gradients.aurora}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[styles.art, { borderRadius: radii.xxl }]}
            >
              <View style={styles.ring1} />
              <View style={styles.ring2} />
              <Ionicons name={item.icon} size={84} color="#fff" />
            </LinearGradient>
            <Text variant="title1" align="center" style={{ marginTop: spacing.xxxl }}>
              {t(item.title)}
            </Text>
            <Text variant="body" tone="secondary" align="center" style={{ marginTop: spacing.md }}>
              {t(item.body)}
            </Text>
          </View>
        )}
      />
      <View style={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xl }}>
        <View style={styles.dots}>
          {SLIDES.map((s, i) => (
            <Dot key={s.key} active={i === index} />
          ))}
        </View>
        <Button
          label={isLast ? t('onboarding.getStarted') : t('common.next')}
          onPress={() => (isLast ? finish() : list.current?.scrollToIndex({ index: index + 1 }))}
          testID="onboarding-next"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    height: 48,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  slide: { alignItems: 'center', justifyContent: 'center' },
  art: {
    width: 260,
    height: 300,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  ring1: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  ring2: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 24 },
  dot: { height: 8, borderRadius: 4 },
});
