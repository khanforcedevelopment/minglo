import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { SwipeDeck, type SwipeDeckHandle } from '@/components/match/SwipeDeck';
import { TopBar } from '@/components/TopBar';
import {
  EmptyState,
  IconButton,
  PreviewBanner,
  PressableScale,
  Screen,
  Wordmark,
} from '@/components/ui';
import { syntheticProfiles } from '@/dev/synthetic';
import { env } from '@/lib/env';
import { useTheme } from '@/theme/ThemeProvider';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

function ActionButton({
  icon,
  color,
  size,
  onPress,
  label,
  gradient,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  size: number;
  onPress: () => void;
  label: string;
  gradient?: boolean;
}) {
  const { colors, gradients, elevation } = useTheme();
  const shadow = {
    shadowColor: elevation.raised.shadowColor,
    shadowOpacity: elevation.raised.shadowOpacity,
    shadowRadius: elevation.raised.shadowRadius,
    shadowOffset: { width: 0, height: elevation.raised.shadowOffsetY },
    elevation: elevation.raised.elevation,
  };
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={label}
      haptic="press"
      scaleTo={0.9}
      style={[{ width: size, height: size, borderRadius: size / 2 }, shadow]}
    >
      {gradient ? (
        <LinearGradient
          colors={gradients.brandVivid}
          style={[styles.action, { borderRadius: size / 2 }]}
        >
          <Ionicons name={icon} size={size * 0.46} color="#fff" />
        </LinearGradient>
      ) : (
        <View
          style={[
            styles.action,
            {
              borderRadius: size / 2,
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.border,
              borderWidth: StyleSheet.hairlineWidth,
            },
          ]}
        >
          <Ionicons name={icon} size={size * 0.46} color={color} />
        </View>
      )}
    </PressableScale>
  );
}

export default function MatchScreen() {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const deck = useRef<SwipeDeckHandle>(null);
  const [index, setIndex] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  // Phase 1 only shows synthetic profiles in development builds. Production shows real candidates from Phase 4.
  const profiles = env.devPreview ? syntheticProfiles : [];

  const onSwiped = useCallback(() => {
    setHistory((h) => [...h, index]);
    setIndex((i) => i + 1);
  }, [index]);

  const rewind = () => {
    const last = history[history.length - 1];
    if (last === undefined) return;
    setHistory((h) => h.slice(0, -1));
    setIndex(last);
  };

  const finished = index >= profiles.length;

  return (
    <Screen>
      <TopBar
        left={<Wordmark size={22} />}
        right={
          <>
            <IconButton
              icon="notifications-outline"
              accessibilityLabel={t('notifications.title')}
              onPress={() => router.push('/notifications')}
              variant="glass"
            />
            <IconButton
              icon="options-outline"
              accessibilityLabel="Filters"
              onPress={() => router.push('/settings')}
              variant="glass"
            />
          </>
        }
      />
      {env.devPreview ? <PreviewBanner text={t('match.previewBanner')} /> : null}
      <View style={styles.deck}>
        {finished ? (
          <EmptyState
            icon="sparkles-outline"
            title={t('match.emptyTitle')}
            body={t('match.emptyBody')}
            actionLabel={profiles.length > 0 ? t('match.startOver') : undefined}
            onAction={() => {
              setIndex(0);
              setHistory([]);
            }}
          />
        ) : (
          <SwipeDeck ref={deck} profiles={profiles} index={index} onSwiped={onSwiped} />
        )}
      </View>
      {!finished ? (
        <View
          style={[styles.actions, { gap: spacing.lg, paddingBottom: 96, paddingTop: spacing.lg }]}
        >
          <ActionButton
            icon="refresh"
            color={colors.gold}
            size={46}
            label="Rewind"
            onPress={rewind}
          />
          <ActionButton
            icon="close"
            color={colors.pass}
            size={60}
            label="Pass"
            onPress={() => deck.current?.swipe('left')}
          />
          <ActionButton
            icon="star"
            color={colors.superLike}
            size={46}
            label="Super Like"
            onPress={() => deck.current?.swipe('up')}
          />
          <ActionButton
            icon="heart"
            color="#fff"
            size={60}
            label="Like"
            gradient
            onPress={() => deck.current?.swipe('right')}
          />
          <ActionButton
            icon="flash"
            color={colors.accent}
            size={46}
            label="Boost"
            onPress={() => router.push('/subscription')}
          />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  deck: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
