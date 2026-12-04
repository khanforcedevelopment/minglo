import { Ionicons } from '@expo/vector-icons';
import type { DiscoverCard, DiscoverSection } from '@minglo/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FlatList,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { TopBar } from '@/components/TopBar';
import { PersonTile } from '@/components/discover/PersonTile';
import {
  Chip,
  EmptyState,
  ErrorState,
  IconButton,
  PreviewBanner,
  PressableScale,
  Screen,
  Skeleton,
  SyntheticBadge,
  Text,
  VerifiedBadge,
} from '@/components/ui';
import { type SyntheticProfile, syntheticProfiles } from '@/dev/synthetic';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { DISCOVER_KEY, useDiscoverEnabled } from '@/lib/discover';
import { env } from '@/lib/env';
import { activeFilterCount, useDiscoverStore } from '@/stores/discover';
import { useTheme } from '@/theme/ThemeProvider';

const FILTERS = ['nearby', 'online', 'new', 'worldwide', 'verified'] as const;
type Filter = (typeof FILTERS)[number];

function Tile({ profile, width }: { profile: SyntheticProfile; width: number }) {
  const { radii, gradients, spacing, colors } = useTheme();
  return (
    <PressableScale
      scaleTo={0.97}
      accessibilityLabel={`${profile.name}, ${profile.age}`}
      style={{ width, height: width * 1.32, marginBottom: spacing.md }}
    >
      <View style={[styles.tile, { borderRadius: radii.lg }]}>
        <LinearGradient
          colors={profile.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Text style={styles.letter}>{profile.name[0]}</Text>
        <LinearGradient colors={gradients.cardScrim} style={styles.scrim} />
        <View style={[styles.tileInfo, { padding: spacing.md }]}>
          <View style={styles.row}>
            {profile.online ? (
              <View style={[styles.dot, { backgroundColor: colors.success }]} />
            ) : null}
            <Text variant="bodyStrong" tone="onBrand" numberOfLines={1}>
              {profile.name}, {profile.age}
            </Text>
            {profile.verified ? (
              <View style={{ marginStart: 4 }}>
                <VerifiedBadge size={15} />
              </View>
            ) : null}
          </View>
          <Text variant="caption" style={{ color: 'rgba(255,255,255,0.8)' }} numberOfLines={1}>
            {profile.city}
          </Text>
        </View>
      </View>
    </PressableScale>
  );
}

function PreviewDiscover() {
  const { t } = useTranslation();
  const { colors, spacing, radii, typography } = useTheme();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<Filter>('nearby');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const tileWidth = (width - spacing.xl * 2 - spacing.md) / 2;

  // Design preview of the skeleton state; Phase 5 replaces this with a cursor-paginated API query.
  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 700);
    return () => clearTimeout(timer);
  }, []);

  const data = useMemo(() => {
    const source = env.devPreview ? syntheticProfiles : [];
    const q = query.trim().toLowerCase();
    return source
      .filter((p) =>
        filter === 'online'
          ? p.online
          : filter === 'verified'
            ? p.verified
            : filter === 'nearby'
              ? p.distanceKm <= 25
              : true,
      )
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.interests.some((i) => i.toLowerCase().includes(q)),
      );
  }, [filter, query]);

  return (
    <Screen>
      <TopBar title={t('discover.title')} right={env.devPreview ? <SyntheticBadge /> : null} />
      <View
        style={[
          styles.search,
          {
            backgroundColor: colors.inputBackground,
            borderRadius: radii.pill,
            borderColor: colors.border,
            paddingHorizontal: spacing.lg,
            marginBottom: spacing.md,
          },
        ]}
      >
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('discover.searchPlaceholder')}
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            { color: colors.textPrimary, fontFamily: typography.fontFamily.body },
          ]}
          accessibilityLabel={t('discover.searchPlaceholder')}
          returnKeyType="search"
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: spacing.sm }}
        style={{ flexGrow: 0, marginBottom: spacing.md }}
      >
        {FILTERS.map((f) => (
          <Chip
            key={f}
            label={t(`discover.${f}`)}
            selected={filter === f}
            onPress={() => setFilter(f)}
          />
        ))}
      </ScrollView>
      {env.devPreview ? <PreviewBanner text={t('discover.previewBanner')} /> : null}
      {loading ? (
        <View style={styles.grid}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton
              key={i}
              width={tileWidth}
              height={tileWidth * 1.32}
              radius={radii.lg}
              style={{ marginBottom: spacing.md }}
            />
          ))}
        </View>
      ) : (
        <Animated.View entering={FadeIn} style={styles.flex}>
          <FlatList
            data={data}
            keyExtractor={(p) => p.id}
            numColumns={2}
            columnWrapperStyle={{ justifyContent: 'space-between' }}
            renderItem={({ item }) => <Tile profile={item} width={tileWidth} />}
            contentContainerStyle={{ paddingBottom: 120, flexGrow: 1 }}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <EmptyState
                icon="people-outline"
                title={t('match.emptyTitle')}
                body={t('match.emptyBody')}
              />
            }
          />
        </Animated.View>
      )}
    </Screen>
  );
}

const SECTIONS: DiscoverSection[] = ['for_you', 'nearby', 'online', 'new', 'worldwide', 'verified'];

/** Minglo Discover backed by the API: sections, modes, filters, search, pagination. */
function LiveDiscover() {
  const { t } = useTranslation();
  const { colors, spacing, radii, typography } = useTheme();
  const { width } = useWindowDimensions();
  const mode = useDiscoverStore((s) => s.mode);
  const setMode = useDiscoverStore((s) => s.setMode);
  const filters = useDiscoverStore((s) => s.filters);
  const [section, setSection] = useState<DiscoverSection>('for_you');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const tileWidth = (width - spacing.xl * 2 - spacing.md) / 2;
  const searching = search.length >= 2;

  const pages = useInfiniteQuery({
    queryKey: [...DISCOVER_KEY, 'feed', searching ? { search } : { section, mode, filters }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      searching
        ? api.discover.search(search, pageParam)
        : api.discover.feed({
            section,
            mode,
            cursor: pageParam,
            limit: 20,
            ...filters,
            city: filters.city.trim() || undefined,
          }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 30_000,
  });

  const items: DiscoverCard[] = useMemo(() => {
    const seen = new Set<string>();
    return (pages.data?.pages ?? [])
      .flatMap((p) => p.items)
      .filter((c) => (seen.has(c.userId) ? false : (seen.add(c.userId), true)));
  }, [pages.data]);
  const needsLocation = pages.data?.pages[0]?.needsLocation === true;
  const filterCount = activeFilterCount(filters);

  const subtitle = (c: DiscoverCard) =>
    [c.city ?? c.countryCode, c.distance?.label].filter(Boolean).join(' · ');

  return (
    <Screen>
      <TopBar
        title={t('discover.title')}
        right={
          <>
            <IconButton
              icon="people-circle-outline"
              accessibilityLabel={t('connections.title')}
              onPress={() => router.push('/connections')}
              variant="glass"
            />
            <IconButton
              icon={filterCount > 0 ? 'options' : 'options-outline'}
              accessibilityLabel={t('discoverFilters.title')}
              onPress={() => router.push('/discover-filters')}
              variant="glass"
            />
          </>
        }
      />
      <View
        style={[
          styles.search,
          {
            backgroundColor: colors.inputBackground,
            borderRadius: radii.pill,
            borderColor: colors.border,
            paddingHorizontal: spacing.lg,
            marginBottom: spacing.md,
          },
        ]}
      >
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={draft}
          onChangeText={(v) => {
            setDraft(v);
            if (v.trim().length === 0) setSearch('');
          }}
          onSubmitEditing={() => setSearch(draft.trim())}
          placeholder={t('discover.searchPlaceholder')}
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            { color: colors.textPrimary, fontFamily: typography.fontFamily.body },
          ]}
          accessibilityLabel={t('discover.searchPlaceholder')}
          returnKeyType="search"
        />
        {draft ? (
          <IconButton
            icon="close-circle"
            size={18}
            accessibilityLabel={t('discover.clearSearch')}
            onPress={() => {
              setDraft('');
              setSearch('');
            }}
          />
        ) : null}
      </View>
      {searching ? null : (
        <>
          <View style={[styles.row, { gap: spacing.sm, marginBottom: spacing.sm }]}>
            <Chip
              label={t('discover.modeDating')}
              icon="heart-outline"
              selected={mode === 'dating'}
              onPress={() => setMode('dating')}
            />
            <Chip
              label={t('discover.modeFriends')}
              icon="people-outline"
              selected={mode === 'friendship'}
              onPress={() => setMode('friendship')}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.sm }}
            style={{ flexGrow: 0, marginBottom: spacing.md }}
          >
            {SECTIONS.map((s) => (
              <Chip
                key={s}
                label={t(`discover.${s === 'for_you' ? 'forYou' : s}`)}
                selected={section === s}
                onPress={() => setSection(s)}
              />
            ))}
          </ScrollView>
        </>
      )}
      {pages.isLoading ? (
        <View style={styles.grid}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton
              key={i}
              width={tileWidth}
              height={tileWidth * 1.32}
              radius={radii.lg}
              style={{ marginBottom: spacing.md }}
            />
          ))}
        </View>
      ) : pages.isError && items.length === 0 ? (
        <ErrorState
          title={describeError(pages.error, t).message}
          actionLabel={t('common.retry')}
          onAction={() => void pages.refetch()}
        />
      ) : needsLocation ? (
        <EmptyState
          icon="location-outline"
          title={t('discover.needsLocationTitle')}
          body={t('discover.needsLocationBody')}
          actionLabel={t('discover.setLocation')}
          onAction={() => router.push('/edit-profile')}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.userId}
          numColumns={2}
          columnWrapperStyle={{ justifyContent: 'space-between', marginBottom: spacing.md }}
          renderItem={({ item }) => (
            <PersonTile
              width={tileWidth}
              person={{ ...item, online: item.activity === 'online', subtitle: subtitle(item) }}
              onPress={() =>
                router.push({ pathname: '/member/[userId]', params: { userId: item.userId } })
              }
            />
          )}
          contentContainerStyle={{ paddingBottom: 120, flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
          }}
          refreshing={pages.isRefetching && !pages.isFetchingNextPage}
          onRefresh={() => void pages.refetch()}
          ListEmptyComponent={
            <EmptyState
              icon="people-outline"
              title={t(searching ? 'discover.noResultsTitle' : 'discover.emptyTitle')}
              body={t(searching ? 'discover.noResultsBody' : 'discover.emptyBody')}
            />
          }
        />
      )}
    </Screen>
  );
}

/** Real Discover when enabled; otherwise the dev preview or a "coming soon" note. */
export default function DiscoverScreen() {
  const { t } = useTranslation();
  const enabled = useDiscoverEnabled();
  if (enabled) return <LiveDiscover />;
  if (env.devPreview) return <PreviewDiscover />;
  return (
    <Screen>
      <TopBar title={t('discover.title')} />
      <EmptyState
        icon="compass-outline"
        title={t('discover.comingSoonTitle')}
        body={t('discover.comingSoonBody')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, height: '100%', marginStart: 8, fontSize: 15 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  tile: { flex: 1, overflow: 'hidden' },
  letter: {
    position: 'absolute',
    alignSelf: 'center',
    top: '18%',
    fontSize: 110,
    lineHeight: 130,
    color: 'rgba(255,255,255,0.10)',
    fontFamily: 'PlusJakartaSans_800ExtraBold',
  },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' },
  tileInfo: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4, marginEnd: 5 },
});
