import { Ionicons } from '@expo/vector-icons';
import type { MatchSummary } from '@minglo/types';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  Avatar,
  EmptyState,
  GlassCard,
  ListGroup,
  ListItem,
  PressableScale,
  Screen,
  Skeleton,
  Text,
  VerifiedBadge,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useMatchEnabled, useMatchQuota, useMatches } from '@/lib/match';
import { useTheme } from '@/theme/ThemeProvider';

function MatchTile({ m, onPress }: { m: MatchSummary; onPress: () => void }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={`${m.displayName}, ${m.age}`}
      style={[styles.tile, { borderRadius: radii.lg, backgroundColor: colors.surfaceElevated }]}
    >
      {m.photoUrl ? (
        <Image source={{ uri: m.photoUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <View style={styles.center}>
          <Avatar name={m.displayName} size={64} />
        </View>
      )}
      <View style={[styles.caption, { padding: spacing.sm }]}>
        <Text variant="caption" tone="onBrand" numberOfLines={1}>
          {m.displayName}, {m.age}
        </Text>
        {m.verified ? <VerifiedBadge size={14} /> : null}
      </View>
    </PressableScale>
  );
}

/** Your matches and how many people liked you. */
export default function Matches() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const enabled = useMatchEnabled();
  const matches = useMatches(enabled);
  const quota = useMatchQuota(enabled);
  const likes = useQuery({ queryKey: ['match', 'likes'], queryFn: api.match.likes, enabled });

  const open = (m: MatchSummary) =>
    router.push({
      pathname: '/member/[userId]',
      params: m.matchId ? { userId: m.userId, matchId: m.matchId } : { userId: m.userId },
    });

  const items = matches.data?.items ?? [];
  const likeCount = likes.data?.count ?? 0;

  return (
    <Screen>
      <ScreenHeader title={t('matches.title')} />
      {!enabled ? (
        <EmptyState
          icon="heart-outline"
          title={t('match.comingSoonTitle')}
          body={t('match.comingSoonBody')}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(m) => m.matchId}
          numColumns={3}
          columnWrapperStyle={{ gap: spacing.sm }}
          contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.xxl }}
          ListHeaderComponent={
            <View style={{ marginBottom: spacing.md }}>
              <ListGroup title={t('matches.likedYou')}>
                <ListItem
                  icon="heart"
                  title={t('matches.likesCount', { count: likeCount })}
                  subtitle={
                    quota.data?.canSeeWhoLikedYou
                      ? t('matches.likesHint')
                      : t('matches.likesLocked')
                  }
                  right={
                    quota.data?.canSeeWhoLikedYou ? undefined : (
                      <Ionicons name="lock-closed" size={16} />
                    )
                  }
                  onPress={
                    quota.data?.canSeeWhoLikedYou ? undefined : () => router.push('/subscription')
                  }
                />
              </ListGroup>
              {quota.data?.canSeeWhoLikedYou && likes.data && likes.data.profiles.length > 0 ? (
                <View style={[styles.row, { gap: spacing.sm, marginBottom: spacing.lg }]}>
                  {likes.data.profiles.slice(0, 3).map((p) => (
                    <View key={p.userId} style={styles.third}>
                      <MatchTile m={p} onPress={() => open(p)} />
                    </View>
                  ))}
                </View>
              ) : null}
              <Text variant="subtitle">{t('matches.yourMatches')}</Text>
            </View>
          }
          ListEmptyComponent={
            matches.isLoading ? (
              <Skeleton height={160} />
            ) : (
              <GlassCard style={{ padding: spacing.lg }}>
                <Text variant="body" tone="secondary">
                  {t('matches.empty')}
                </Text>
              </GlassCard>
            )
          }
          renderItem={({ item }) => (
            <View style={styles.third}>
              <MatchTile m={item} onPress={() => open(item)} />
            </View>
          )}
          refreshing={matches.isRefetching}
          onRefresh={() => {
            void matches.refetch();
            void likes.refetch();
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tile: { aspectRatio: 0.78, overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  caption: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  row: { flexDirection: 'row' },
  third: { flex: 1 / 3 },
});
