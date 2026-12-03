import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTranslation } from 'react-i18next';
import { LogoMark, Text } from '@/components/ui';
import { usePreferences } from '@/stores/preferences';
import { refreshSession, useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

/** Animated brand splash shown after the native splash, then routes onward. */
export default function Splash() {
  const { gradients, motion } = useTheme();
  const { t } = useTranslation();
  const onboardingComplete = usePreferences((s) => s.onboardingComplete);

  const logoScale = useSharedValue(0.6);
  const logoOpacity = useSharedValue(0);
  const textOpacity = useSharedValue(0);
  const textY = useSharedValue(12);
  const glow = useSharedValue(0);

  useEffect(() => {
    // Restore the session (refresh-token rotation) while the animation plays.
    const restored = refreshSession();
    const go = () => {
      void restored.then(() => {
        if (useSession.getState().status === 'signedIn') router.replace('/(tabs)/match');
        else router.replace(onboardingComplete ? '/(auth)/welcome' : '/(auth)/onboarding');
      });
    };
    logoOpacity.value = withTiming(1, { duration: 320 });
    logoScale.value = withSequence(
      withSpring(1.08, motion.spring.bouncy),
      withSpring(1, motion.spring.gentle),
    );
    glow.value = withDelay(200, withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }));
    textOpacity.value = withDelay(380, withTiming(1, { duration: 420 }));
    textY.value = withDelay(
      380,
      withTiming(0, { duration: 420, easing: Easing.out(Easing.cubic) }),
    );
    const timer = setTimeout(() => {
      logoOpacity.value = withTiming(0, { duration: 220 }, () => scheduleOnRN(go));
    }, motion.duration.splash);
    return () => clearTimeout(timer);
  }, [glow, logoOpacity, logoScale, motion, onboardingComplete, textOpacity, textY]);

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));
  const glowStyle = useAnimatedStyle(() => ({
    opacity: glow.value * 0.55,
    transform: [{ scale: 0.6 + glow.value * 0.6 }],
  }));
  const textStyle = useAnimatedStyle(() => ({
    opacity: textOpacity.value,
    transform: [{ translateY: textY.value }],
  }));

  return (
    <LinearGradient colors={gradients.night} style={styles.center}>
      <Animated.View style={[styles.glow, glowStyle]}>
        <LinearGradient
          colors={['rgba(130,71,245,0.55)', 'rgba(242,53,141,0.0)']}
          style={styles.glowFill}
        />
      </Animated.View>
      <Animated.View style={logoStyle}>
        <LogoMark size={104} />
      </Animated.View>
      <Animated.View style={[styles.text, textStyle]}>
        <Text variant="display" tone="onBrand" align="center" style={styles.word}>
          minglo
        </Text>
        <Text variant="callout" align="center" style={styles.tagline}>
          {t('brand.tagline')}
        </Text>
      </Animated.View>
      <View style={styles.footer} />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: 340, height: 340, borderRadius: 170, overflow: 'hidden' },
  glowFill: { flex: 1, borderRadius: 170 },
  text: { marginTop: 24, alignItems: 'center' },
  word: { letterSpacing: -1.2 },
  tagline: { color: 'rgba(255,255,255,0.75)', marginTop: 4 },
  footer: { position: 'absolute', bottom: 48 },
});
