import { Ionicons } from '@expo/vector-icons';
import type { MatchCandidate, MatchQuota, MatchSummary, SwipeAction } from '@minglo/types';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { MatchCelebration } from '@/components/match/MatchCelebration';
import { SwipeDeck, type SwipeDeckHandle, type SwipeDirection } from '@/components/match/SwipeDeck';
import type { DeckCard } from '@/components/match/types';
import { TopBar } from '@/components/TopBar';
import {
  EmptyState,
  IconButton,
  PreviewBanner,
  PressableScale,
  Screen,
  Skeleton,
  Text,
  Wordmark,
} from '@/components/ui';
import { syntheticProfiles } from '@/dev/synthetic';
import { api, useAppConfig } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { env } from '@/lib/env';
import {
  QUOTA_KEY,
  cardFromCandidate,
  cardFromSynthetic,
  useMatchEnabled,
  useMatchQuota,
} from '@/lib/match';
import { useMyProfile } from '@/lib/profile';
import { useTheme } from '@/theme/ThemeProvider';

function ActionButton({
  icon,
  color,
  size,
  onPress,
  label,
  gradient,
  locked,
  badge,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  size: number;
  onPress: () => void;
  label: string;
  gradient?: boolean;
  locked?: boolean;
  badge?: string;
  disabled?: boolean;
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
      onPress={disabled ? undefined : onPress}
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      haptic="press"
      scaleTo={0.9}
      style={[
        { width: size, height: size, borderRadius: size / 2, opacity: disabled ? 0.45 : 1 },
        shadow,
      ]}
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
      {locked || badge ? (
        <View style={[styles.badge, { backgroundColor: locked ? colors.gold : colors.primary }]}>
          {locked ? (
            <Ionicons name="lock-closed" size={10} color="#3B2A00" />
          ) : (
            <Text variant="caption" tone="onBrand" style={styles.badgeText}>
              {badge}
            </Text>
          )}
        </View>
      ) : null}
    </PressableScale>
  );
}

const DIRECTION_ACTION: Record<SwipeDirection, SwipeAction> = {
  left: 'pass',
  right: 'like',
  up: 'super_like',
};

export default function MatchScreen() {
  const enabled = useMatchEnabled();
  if (enabled) return <LiveMatch />;
  return <PreviewMatch />;
}

/** Real candidates from the recommendation engine. */
function LiveMatch() {
  const { t, i18n } = useTranslation();
  const { colors, spacing } = useTheme();
  const qc = useQueryClient();
  const deck = useRef<SwipeDeckHandle>(null);
  const config = useAppConfig();
  const me = useMyProfile();
  const quota = useMatchQuota();
  const [swiped, setSwiped] = useState<Set<string>>(() => new Set());
  const [rewound, setRewound] = useState<MatchCandidate[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState<MatchSummary | null>(null);

  const pages = useInfiniteQuery({
    queryKey: ['match', 'candidates'],
    queryFn: ({ pageParam }) => api.match.candidates(pageParam, 10),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const cards = useMemo(() => {
    const seen = new Set<string>();
    const all = [...rewound, ...(pages.data?.pages.flatMap((p) => p.items) ?? [])];
    const out: DeckCard[] = [];
    for (const c of all) {
      const id = c.profile.userId;
      if (seen.has(id) || swiped.has(id)) continue;
      seen.add(id);
      out.push(cardFromCandidate(c, t));
    }
    return out;
  }, [pages.data, rewound, swiped, t]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  useEffect(() => {
    if (cards.length < 3 && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [cards.length, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const setQuota = useCallback((q: MatchQuota) => qc.setQueryData(QUOTA_KEY, q), [qc]);

  const onSwiped = useCallback(
    (card: DeckCard, direction: SwipeDirection) => {
      setMessage(null);
      setSwiped((s) => new Set(s).add(card.id));
      api.match
        .swipe({ targetId: card.id, action: DIRECTION_ACTION[direction] })
        .then((res) => {
          setQuota(res.quota);
          if (res.match) {
            setCelebrate(res.match);
            void qc.invalidateQueries({ queryKey: ['match', 'matches'] });
          }
        })
        .catch((err: unknown) => {
          // Put the card back so nothing is silently lost.
          setSwiped((s) => {
            const next = new Set(s);
            next.delete(card.id);
            return next;
          });
          setMessage(describeError(err, t).message);
        });
    },
    [qc, setQuota, t],
  );

  const rewind = async () => {
    if (!quota.data?.canRewind) {
      router.push('/subscription');
      return;
    }
    try {
      const res = await api.match.rewind();
      setQuota(res.quota);
      const candidate = res.candidate;
      if (candidate) {
        setRewound((r) => [
          candidate,
          ...r.filter((x) => x.profile.userId !== candidate.profile.userId),
        ]);
        setSwiped((s) => {
          const next = new Set(s);
          next.delete(candidate.profile.userId);
          return next;
        });
      }
    } catch (err) {
      setMessage(describeError(err, t).message);
    }
  };

  const boost = async () => {
    const q = quota.data;
    if (!q || (q.boostsLeft <= 0 && !q.activeBoostEndsAt)) {
      router.push('/subscription');
      return;
    }
    if (q.activeBoostEndsAt) {
      setMessage(t('match.boostRunning'));
      return;
    }
    try {
      setQuota(await api.match.boost());
      setMessage(t('match.boostStarted'));
    } catch (err) {
      setMessage(describeError(err, t).message);
    }
  };

  const reload = () => {
    setSwiped(new Set());
    setRewound([]);
    void pages.refetch();
  };

  const q = quota.data;
  const top = cards[0];
  const loading = pages.isLoading;
  const finished = !loading && !top && !hasNextPage;

  return (
    <Screen>
      <TopBar
        left={<Wordmark size={22} />}
        right={
          <>
            <IconButton
              icon="heart-circle-outline"
              accessibilityLabel={t('matches.title')}
              onPress={() => router.push('/matches')}
              variant="glass"
            />
            <IconButton
              icon="options-outline"
              accessibilityLabel={t('matchFilters.title')}
              onPress={() => router.push('/match-filters')}
              variant="glass"
            />
          </>
        }
      />
      <FormMessage text={message} tone="secondary" />
      {q?.activeBoostEndsAt ? (
        <Text variant="caption" tone="accent" style={{ marginBottom: spacing.sm }}>
          {t('match.boostActiveUntil', {
            time: new Date(q.activeBoostEndsAt).toLocaleTimeString(i18n.language, {
              hour: '2-digit',
              minute: '2-digit',
            }),
          })}
        </Text>
      ) : null}
      <View style={styles.deck}>
        {loading ? (
          <Skeleton height={460} radius={28} />
        ) : pages.isError ? (
          <EmptyState
            icon="cloud-offline-outline"
            title={t('states.errorTitle')}
            body={describeError(pages.error, t).message}
            actionLabel={t('common.retry')}
            onAction={reload}
          />
        ) : finished ? (
          <EmptyState
            icon="sparkles-outline"
            title={t('match.emptyTitle')}
            body={t('match.emptyBodyLive')}
            actionLabel={t('matchFilters.title')}
            onAction={() => router.push('/match-filters')}
          />
        ) : top ? (
          <SwipeDeck
            ref={deck}
            profiles={cards}
            index={0}
            onSwiped={onSwiped}
            onOpen={(c) => router.push({ pathname: '/member/[userId]', params: { userId: c.id } })}
          />
        ) : (
          <Skeleton height={460} radius={28} />
        )}
      </View>
      <View
        style={[styles.actions, { gap: spacing.lg, paddingBottom: 96, paddingTop: spacing.lg }]}
      >
        <ActionButton
          icon="refresh"
          color={colors.gold}
          size={46}
          label={t('match.rewind')}
          locked={q ? !q.canRewind : false}
          onPress={() => void rewind()}
        />
        <ActionButton
          icon="close"
          color={colors.pass}
          size={60}
          label={t('match.pass')}
          disabled={!top}
          onPress={() => deck.current?.swipe('left')}
        />
        <ActionButton
          icon="star"
          color={colors.superLike}
          size={46}
          label={t('match.superLikeAction')}
          badge={q ? String(q.superLikesLeft + (q.superLikeCredits ?? 0)) : undefined}
          disabled={!top || (q?.superLikesLeft === 0 && !q?.superLikeCredits)}
          onPress={() => deck.current?.swipe('up')}
        />
        <ActionButton
          icon="heart"
          color="#fff"
          size={60}
          label={t('match.likeAction')}
          gradient
          disabled={!top || q?.likesLeft === 0}
          onPress={() => deck.current?.swipe('right')}
        />
        <ActionButton
          icon="flash"
          color={colors.accent}
          size={46}
          label={t('match.boost')}
          locked={q ? q.boostsLeft <= 0 && !q.activeBoostEndsAt : false}
          onPress={() => void boost()}
        />
      </View>
      {q && q.likesLeft !== 'unlimited' ? (
        <Text variant="caption" tone="muted" style={[styles.quota, { bottom: 76 }]}>
          {t('match.likesLeft', { count: q.likesLeft })}
        </Text>
      ) : null}
      <MatchCelebration
        match={celebrate}
        myName={me.data?.displayName ?? ''}
        myPhotoUrl={me.data?.photos[0]?.thumbUrl ?? null}
        messagingEnabled={config.data?.features['messaging.enabled'] === true}
        onMessage={() => setCelebrate(null)}
        onViewProfile={() => {
          const m = celebrate;
          setCelebrate(null);
          if (m) {
            router.push({
              pathname: '/member/[userId]',
              params: { userId: m.userId, matchId: m.matchId },
            });
          }
        }}
        onClose={() => setCelebrate(null)}
      />
    </Screen>
  );
}

/**
 * Before Minglo Match is switched on: development builds show a clearly
 * labelled synthetic design preview; other builds show that it is coming.
 */
function PreviewMatch() {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const deck = useRef<SwipeDeckHandle>(null);
  const [index, setIndex] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const profiles = useMemo(
    () => (env.devPreview ? syntheticProfiles.map((p) => cardFromSynthetic(p, t)) : []),
    [t],
  );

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
      <TopBar left={<Wordmark size={22} />} />
      {env.devPreview ? <PreviewBanner text={t('match.previewBanner')} /> : null}
      <View style={styles.deck}>
        {finished ? (
          <EmptyState
            icon="sparkles-outline"
            title={env.devPreview ? t('match.emptyTitle') : t('match.comingSoonTitle')}
            body={env.devPreview ? t('match.emptyBody') : t('match.comingSoonBody')}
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
            label={t('match.rewind')}
            onPress={rewind}
          />
          <ActionButton
            icon="close"
            color={colors.pass}
            size={60}
            label={t('match.pass')}
            onPress={() => deck.current?.swipe('left')}
          />
          <ActionButton
            icon="star"
            color={colors.superLike}
            size={46}
            label={t('match.superLikeAction')}
            onPress={() => deck.current?.swipe('up')}
          />
          <ActionButton
            icon="heart"
            color="#fff"
            size={60}
            label={t('match.likeAction')}
            gradient
            onPress={() => deck.current?.swipe('right')}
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
  badge: {
    position: 'absolute',
    top: -2,
    end: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { fontSize: 10, lineHeight: 12 },
  quota: { position: 'absolute', alignSelf: 'center' },
});
