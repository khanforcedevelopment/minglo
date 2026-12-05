import type { Post, PostPage } from '@minglo/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type ReactElement, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, View } from 'react-native';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { NativeAdCard } from '@/components/ads/NativeAdCard';
import { useAdsConfig } from '@/lib/ads';
import { isAdSlot, withAdSlots } from '@/lib/adsCore';
import { describeError } from '@/lib/auth';
import { SOCIAL_KEY } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';
import { PostCard } from './PostCard';
import { PostReportPanel } from './PostReportPanel';

/** Cursor-paginated list of posts with pull to refresh and reporting. */
export function PostList({
  listKey,
  fetchPage,
  header,
  emptyTitle,
  emptyBody,
}: {
  /** Cache key under ['social', 'list', ...]. */
  listKey: readonly unknown[];
  fetchPage: (cursor?: string) => Promise<PostPage>;
  header?: ReactElement | null;
  emptyTitle: string;
  emptyBody?: string;
}) {
  const { t } = useTranslation();
  const { spacing, radii } = useTheme();
  const [reporting, setReporting] = useState<Post | null>(null);
  const pages = useInfiniteQuery({
    queryKey: [...SOCIAL_KEY, 'list', ...listKey],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 15_000,
  });
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (pages.data?.pages ?? [])
      .flatMap((p) => p.items)
      .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  }, [pages.data]);

  // Native ads between posts, only for plans that show ads and while nobody is reporting.
  const ads = useAdsConfig().data;
  const showAds = Boolean(ads?.enabled) && !reporting;
  const rows = useMemo(
    () => withAdSlots(items, ads?.nativeEvery ?? 8, showAds),
    [items, ads?.nativeEvery, showAds],
  );

  const top = (
    <>
      {header}
      {reporting ? <PostReportPanel post={reporting} onDone={() => setReporting(null)} /> : null}
    </>
  );

  if (pages.isLoading) {
    return (
      <View style={{ gap: spacing.md }}>
        {header}
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={180} radius={radii.lg} />
        ))}
      </View>
    );
  }
  if (pages.isError && items.length === 0) {
    return (
      <View style={{ flex: 1 }}>
        {header}
        <ErrorState
          title={describeError(pages.error, t).message}
          actionLabel={t('common.retry')}
          onAction={() => void pages.refetch()}
        />
      </View>
    );
  }
  return (
    <FlatList
      data={rows}
      keyExtractor={(p) => (isAdSlot(p) ? `ad-${p.ad}` : p.id)}
      renderItem={({ item }) =>
        isAdSlot(item) ? <NativeAdCard /> : <PostCard post={item} onReport={setReporting} />
      }
      ListHeaderComponent={top}
      contentContainerStyle={{ paddingBottom: 120, flexGrow: 1 }}
      showsVerticalScrollIndicator={false}
      onEndReachedThreshold={0.6}
      onEndReached={() => {
        if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
      }}
      refreshing={pages.isRefetching && !pages.isFetchingNextPage}
      onRefresh={() => void pages.refetch()}
      ListEmptyComponent={
        <EmptyState icon="newspaper-outline" title={emptyTitle} body={emptyBody} />
      }
    />
  );
}
