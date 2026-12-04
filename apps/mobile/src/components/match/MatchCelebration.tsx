import { Ionicons } from '@expo/vector-icons';
import type { MatchSummary } from '@minglo/types';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Avatar, Button, Text } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';

interface Props {
  match: MatchSummary | null;
  myName: string;
  myPhotoUrl: string | null;
  messagingEnabled: boolean;
  onMessage: () => void;
  onViewProfile: () => void;
  onClose: () => void;
}

function Portrait({ url, name, tilt }: { url: string | null; name: string; tilt: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.portrait,
        { borderColor: colors.textOnBrand, transform: [{ rotate: `${tilt}deg` }] },
      ]}
    >
      {url ? (
        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <View style={styles.center}>
          <Avatar name={name} size={96} />
        </View>
      )}
    </View>
  );
}

/** Full-screen "It's a match" moment with an original pulse and pop animation. */
export function MatchCelebration({
  match,
  myName,
  myPhotoUrl,
  messagingEnabled,
  onMessage,
  onViewProfile,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const { gradients, spacing } = useTheme();
  const pop = useSharedValue(0.4);
  const fade = useSharedValue(0);
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (!match) return;
    haptics.success();
    pop.set(0.4);
    fade.set(0);
    pop.set(withSpring(1, { damping: 9, stiffness: 140 }));
    fade.set(withTiming(1, { duration: 350 }));
    pulse.set(
      withDelay(
        400,
        withRepeat(
          withSequence(withTiming(1.18, { duration: 420 }), withTiming(1, { duration: 420 })),
          -1,
        ),
      ),
    );
  }, [match, pop, fade, pulse]);

  const titleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pop.get() }],
    opacity: fade.get(),
  }));
  const heartStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.get() }] }));
  const bodyStyle = useAnimatedStyle(() => ({ opacity: fade.get() }));

  return (
    <Modal visible={!!match} transparent animationType="fade" onRequestClose={onClose}>
      <LinearGradient colors={gradients.aurora} style={[styles.fill, { padding: spacing.xl }]}>
        {match ? (
          <>
            <Animated.View style={[styles.center, titleStyle]}>
              <Text variant="display" tone="onBrand" style={styles.centerText}>
                {t('match.itsAMatch')}
              </Text>
              <Text
                variant="body"
                tone="onBrand"
                style={[styles.centerText, { marginTop: spacing.sm }]}
              >
                {t('match.matchBody', { name: match.displayName })}
              </Text>
            </Animated.View>
            <Animated.View style={[styles.pair, { marginVertical: spacing.xxl }, bodyStyle]}>
              <Portrait url={myPhotoUrl} name={myName} tilt={-8} />
              <Animated.View style={[styles.heart, heartStyle]}>
                <Ionicons name="heart" size={34} color="#fff" />
              </Animated.View>
              <Portrait url={match.photoUrl} name={match.displayName} tilt={8} />
            </Animated.View>
            <Animated.View style={[{ gap: spacing.sm, alignSelf: 'stretch' }, bodyStyle]}>
              <Button
                label={messagingEnabled ? t('match.sendMessage') : t('match.messagingSoon')}
                icon="chatbubble-ellipses-outline"
                disabled={!messagingEnabled}
                onPress={onMessage}
              />
              <Button label={t('match.viewProfile')} variant="secondary" onPress={onViewProfile} />
              <Button label={t('match.keepSwiping')} variant="ghost" onPress={onClose} />
            </Animated.View>
          </>
        ) : null}
      </LinearGradient>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', justifyContent: 'center', flex: 1 },
  centerText: { textAlign: 'center' },
  pair: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  portrait: {
    width: 130,
    height: 170,
    borderRadius: 20,
    borderWidth: 3,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  heart: {
    width: 64,
    height: 64,
    borderRadius: 32,
    marginHorizontal: -18,
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF4D6D',
  },
});
