import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

const COLORS = ['#FF4D6D', '#FF8FA3', '#FFB703', '#C77DFF', '#4CC9F0'];
const DURATION_MS = 2200;
const MAX_ON_SCREEN = 24;

function Heart({ seed }: { seed: number }) {
  const progress = useSharedValue(0);
  const drift = ((seed * 37) % 60) - 30;
  useEffect(() => {
    progress.set(withTiming(1, { duration: DURATION_MS, easing: Easing.out(Easing.quad) }));
  }, [progress]);
  const style = useAnimatedStyle(() => ({
    opacity: 1 - progress.get(),
    transform: [
      { translateY: -260 * progress.get() },
      { translateX: drift * Math.sin(progress.get() * Math.PI) },
      { scale: 0.6 + 0.6 * Math.min(1, progress.get() * 4) },
    ],
  }));
  return (
    <Animated.View style={[styles.heart, style]}>
      <Ionicons name="heart" size={30} color={COLORS[seed % COLORS.length]} />
    </Animated.View>
  );
}

/** Animated hearts that float up each time `tick` grows (taps here and hearts from others). */
export function FloatingHearts({ tick }: { tick: number }) {
  const [hearts, setHearts] = useState<number[]>([]);
  const last = useRef(tick);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    const added = Math.min(tick - last.current, 8);
    last.current = tick;
    if (added <= 0) return;
    const ids = Array.from({ length: added }, (_, i) => tick * 10 + i);
    // Timers (not setState in the effect body) so a burst of events renders once.
    timers.current.push(
      setTimeout(() => setHearts((h) => [...h, ...ids].slice(-MAX_ON_SCREEN)), 0),
      setTimeout(() => setHearts((h) => h.filter((x) => !ids.includes(x))), DURATION_MS + 100),
    );
  }, [tick]);
  useEffect(
    () => () => {
      for (const t of timers.current) clearTimeout(t);
    },
    [],
  );
  return (
    <View pointerEvents="none" style={styles.layer} accessibilityElementsHidden>
      {hearts.map((id) => (
        <Heart key={id} seed={id} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', right: 12, bottom: 90, width: 80, height: 300 },
  heart: { position: 'absolute', bottom: 0, right: 20 },
});
