import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { TopBar } from '@/components/TopBar';
import { PostList } from '@/components/social/PostList';
import {
  Button,
  Chip,
  EmptyState,
  GlassCard,
  IconButton,
  PressableScale,
  Screen,
  Skeleton,
  Text,
} from '@/components/ui';
import { AnnouncementBanner } from '@/components/growth/AnnouncementBanner';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { SOCIAL_KEY, useFlag, useSocialEnabled } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

const SECTIONS = ['following', 'trending', 'communities'] as const;
type Section = (typeof SECTIONS)[number];

function TrendingTags() {
  const { spacing } = useTheme();
  const tags = useQuery({
    queryKey: [...SOCIAL_KEY, 'trending-tags'],
    queryFn: api.social.trendingHashtags,
    staleTime: 60_000,
  });
  if (!tags.data || tags.data.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: spacing.sm }}
      style={{ flexGrow: 0, marginBottom: spacing.md }}
    >
      {tags.data.map((h) => (
        <Chip
          key={h.tag}
          label={`#${h.tag}`}
          onPress={() => router.push({ pathname: '/hashtag/[tag]', params: { tag: h.tag } })}
        />
      ))}
    </ScrollView>
  );
}

function Communities() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { spacing, radii } = useTheme();
  const [busy, setBusy] = useState<string | null>(null);
  const list = useQuery({
    queryKey: [...SOCIAL_KEY, 'communities'],
    queryFn: api.social.communities,
  });
  if (list.isLoading) return <Skeleton height={200} radius={radii.lg} />;
  const toggle = async (slug: string, joined: boolean) => {
    setBusy(slug);
    try {
      if (joined) await api.social.leaveCommunity(slug);
      else await api.social.joinCommunity(slug);
      await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'communities'] });
      void qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'list', 'home'] });
    } catch (err) {
      Alert.alert(t('social.failed'), describeError(err, t).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <FlatList
      data={list.data ?? []}
      keyExtractor={(c) => c.slug}
      contentContainerStyle={{ paddingBottom: 120, gap: spacing.sm }}
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={
        <Text variant="footnote" tone="secondary" style={{ marginBottom: spacing.sm }}>
          {t('social.communitiesHint')}
        </Text>
      }
      renderItem={({ item }) => (
        <GlassCard style={{ padding: spacing.md }}>
          <View style={[styles.row, { gap: spacing.md }]}>
            <PressableScale
              style={styles.flex}
              accessibilityLabel={t(`interests.${item.slug}`, { defaultValue: item.slug })}
              onPress={() =>
                router.push({ pathname: '/community/[slug]', params: { slug: item.slug } })
              }
            >
              <Text variant="bodyStrong">
                {t(`interests.${item.slug}`, { defaultValue: item.slug })}
              </Text>
              <Text variant="caption" tone="secondary">
                {t('social.members', { count: item.memberCount })}
              </Text>
            </PressableScale>
            <Button
              label={t(item.joined ? 'social.leave' : 'social.join')}
              variant={item.joined ? 'outline' : 'primary'}
              size="sm"
              fullWidth={false}
              loading={busy === item.slug}
              onPress={() => void toggle(item.slug, item.joined)}
            />
          </View>
        </GlassCard>
      )}
    />
  );
}

/** Minglo social feed: people you follow, trending posts and communities. */
function LiveFeed() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const checkIn = useFlag('rewards.dailyCheckIn');
  const achievements = useFlag('social.achievements');
  const rankings = useFlag('social.rankings');
  const rewards = checkIn || achievements || rankings;
  const [section, setSection] = useState<Section>('following');
  return (
    <Screen>
      <TopBar
        title={t('social.title')}
        right={
          <>
            {rewards ? (
              <IconButton
                icon="trophy-outline"
                accessibilityLabel={t('rewards.title')}
                onPress={() => router.push('/rewards')}
                variant="glass"
              />
            ) : null}
            <IconButton
              icon="bookmark-outline"
              accessibilityLabel={t('social.savedPosts')}
              onPress={() => router.push('/saved-posts')}
              variant="glass"
            />
            <IconButton
              icon="add"
              accessibilityLabel={t('social.compose')}
              onPress={() => router.push('/compose')}
            />
          </>
        }
      />
      <View style={[styles.row, { gap: spacing.sm, marginBottom: spacing.md }]}>
        {SECTIONS.map((s) => (
          <Chip
            key={s}
            label={t(`social.sections.${s}`)}
            selected={section === s}
            onPress={() => setSection(s)}
          />
        ))}
      </View>
      {section === 'following' ? (
        <PostList
          listKey={['home']}
          fetchPage={(cursor) => api.social.feed(cursor, 20)}
          header={<AnnouncementBanner />}
          emptyTitle={t('social.emptyHomeTitle')}
          emptyBody={t('social.emptyHomeBody')}
        />
      ) : section === 'trending' ? (
        <PostList
          listKey={['trending']}
          fetchPage={(cursor) => api.social.trending(cursor, 20)}
          header={<TrendingTags />}
          emptyTitle={t('social.emptyTrendingTitle')}
        />
      ) : (
        <Communities />
      )}
    </Screen>
  );
}

export default function FeedScreen() {
  const { t } = useTranslation();
  const enabled = useSocialEnabled();
  if (enabled) return <LiveFeed />;
  return (
    <Screen>
      <TopBar title={t('social.title')} />
      <EmptyState
        icon="newspaper-outline"
        title={t('social.comingSoonTitle')}
        body={t('social.comingSoonBody')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
