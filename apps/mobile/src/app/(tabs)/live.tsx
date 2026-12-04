import { Ionicons } from '@expo/vector-icons';
import type { LiveStream } from '@minglo/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { TopBar } from '@/components/TopBar';
import {
  Avatar,
  Button,
  Chip,
  EmptyState,
  ErrorState,
  LiveBadge,
  PressableScale,
  Screen,
  Skeleton,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { LIVE_KEY, formatCount, useLiveAvailability } from '@/lib/live';
import { useTheme } from '@/theme/ThemeProvider';

const TABS = ['popular', 'nearby', 'new', 'following'] as const;
type Tab = (typeof TABS)[number];

function StreamCard({ stream }: { stream: LiveStream }) {
  const { t } = useTranslation();
  const { gradients, radii, spacing } = useTheme();
  return (
    <PressableScale
      style={styles.card}
      onPress={() => router.push({ pathname: '/live/[id]', params: { id: stream.id } })}
      accessibilityRole="button"
      accessibilityLabel={t('liveRoom.openStream', {
        name: stream.host.displayName,
        title: stream.title,
        count: stream.viewerCount,
      })}
    >
      <LinearGradient
        colors={gradients.aurora}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.cardInner, { borderRadius: radii.lg, padding: spacing.md }]}
      >
        <View style={styles.cardTop}>
          <LiveBadge />
          <View style={styles.viewers}>
            <Ionicons name="eye" size={13} color="#fff" />
            <Text variant="caption" tone="onBrand">
              {formatCount(stream.viewerCount)}
            </Text>
          </View>
        </View>
        <View style={styles.cardCenter}>
          <Avatar name={stream.host.displayName} size={64} ring />
          {stream.guests.length > 0 ? (
            <Text variant="caption" tone="onBrand" style={{ marginTop: spacing.xs }}>
              {t('liveRoom.withGuests', { count: stream.guests.length })}
            </Text>
          ) : null}
        </View>
        <Text variant="bodyStrong" tone="onBrand" numberOfLines={1}>
          {stream.host.displayName}
          {stream.host.verified ? ' ✓' : ''}
        </Text>
        <Text variant="caption" tone="onBrand" numberOfLines={2} style={{ opacity: 0.85 }}>
          {stream.title}
        </Text>
      </LinearGradient>
    </PressableScale>
  );
}

function LiveList({ tab }: { tab: Tab }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const list = useInfiniteQuery({
    queryKey: [...LIVE_KEY, 'list', tab],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.live.list({ tab, cursor: pageParam }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const items = (list.data?.pages ?? []).flatMap((p) => p.items);
  if (list.isLoading) return <Skeleton height={260} />;
  if (list.isError) {
    return (
      <ErrorState
        title={describeError(list.error, t).message}
        actionLabel={t('common.retry')}
        onAction={() => void list.refetch()}
      />
    );
  }
  return (
    <FlatList
      data={items}
      keyExtractor={(s) => s.id}
      numColumns={2}
      scrollEnabled={false}
      columnWrapperStyle={{ gap: spacing.md }}
      contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
      renderItem={({ item }) => <StreamCard stream={item} />}
      onEndReached={() => {
        if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
      }}
      ListEmptyComponent={
        <EmptyState
          icon="radio-outline"
          title={tab === 'following' ? t('liveRoom.emptyFollowing') : t('live.emptyTitle')}
          body={t('liveRoom.emptyBody')}
        />
      }
    />
  );
}

export default function LiveScreen() {
  const { t } = useTranslation();
  const { gradients, radii, spacing } = useTheme();
  const [tab, setTab] = useState<Tab>('popular');
  const live = useLiveAvailability();
  const note =
    live.reason === 'disabled'
      ? t('live.disabled')
      : live.reason
        ? t(`liveRoom.unavailable.${live.reason}`)
        : t('liveRoom.heroBody');

  return (
    <Screen scroll>
      <TopBar title={t('live.title')} right={<LiveBadge />} />
      <Animated.View entering={FadeInDown.duration(400)}>
        <LinearGradient
          colors={gradients.aurora}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, { borderRadius: radii.xl, padding: spacing.xl }]}
        >
          <View style={styles.heroIcon}>
            <Ionicons name="videocam" size={28} color="#fff" />
          </View>
          <Text variant="title2" tone="onBrand" style={{ marginTop: spacing.md }}>
            {t('live.title')}
          </Text>
          <Text
            variant="footnote"
            style={{
              color: 'rgba(255,255,255,0.82)',
              marginTop: spacing.xs,
              marginBottom: spacing.lg,
            }}
          >
            {note}
          </Text>
          <Button
            label={t('live.goLive')}
            variant="secondary"
            icon="radio-outline"
            size="md"
            fullWidth={false}
            disabled={!live.host}
            onPress={() => router.push('/live/start')}
          />
        </LinearGradient>
      </Animated.View>
      {live.watch ? (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.sm }}
            style={{ marginVertical: spacing.xl, flexGrow: 0 }}
          >
            {TABS.map((k) => (
              <Chip
                key={k}
                label={t(`liveRoom.tabs.${k}`)}
                selected={tab === k}
                onPress={() => setTab(k)}
              />
            ))}
          </ScrollView>
          <LiveList tab={tab} />
        </>
      ) : (
        <View style={{ marginTop: spacing.xl }}>
          <EmptyState
            icon="radio-outline"
            title={t('live.emptyTitle')}
            body={t('live.emptyBody')}
          />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { overflow: 'hidden' },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { flex: 1 },
  cardInner: { height: 240, justifyContent: 'space-between' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardCenter: { alignItems: 'center' },
  viewers: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.3)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
});
