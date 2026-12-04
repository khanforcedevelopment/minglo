import { Ionicons } from '@expo/vector-icons';
import type { Conversation } from '@minglo/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { TopBar } from '@/components/TopBar';
import {
  Avatar,
  Chip,
  EmptyState,
  ErrorState,
  PreviewBanner,
  PressableScale,
  Screen,
  SyntheticBadge,
  Text,
} from '@/components/ui';
import { syntheticConversations, syntheticProfiles } from '@/dev/synthetic';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { env } from '@/lib/env';
import {
  MESSAGING_KEY,
  isMuted,
  messagePreview,
  useMessagingEnabled,
  useRealtimeState,
} from '@/lib/messaging';
import { useCallAvailability } from '@/lib/calls';
import { timeAgo } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

function MessagesPreview() {
  const { t } = useTranslation();
  const { colors, spacing, radii, typography } = useTheme();
  const [query, setQuery] = useState('');
  const conversations = (env.devPreview ? syntheticConversations : []).filter((c) =>
    c.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const matches = env.devPreview ? syntheticProfiles.slice(0, 5) : [];

  return (
    <Screen>
      <TopBar title={t('messages.title')} right={env.devPreview ? <SyntheticBadge /> : null} />
      <View
        style={[
          styles.search,
          {
            backgroundColor: colors.inputBackground,
            borderRadius: radii.pill,
            borderColor: colors.border,
            paddingHorizontal: spacing.lg,
            marginBottom: spacing.lg,
          },
        ]}
      >
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('messages.searchPlaceholder')}
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            { color: colors.textPrimary, fontFamily: typography.fontFamily.body },
          ]}
          accessibilityLabel={t('messages.searchPlaceholder')}
        />
      </View>
      {env.devPreview ? <PreviewBanner text={t('messages.previewBanner')} /> : null}
      {matches.length > 0 ? (
        <>
          <Text variant="overline" tone="muted" style={{ marginBottom: spacing.md }}>
            {t('messages.newMatches')}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, marginBottom: spacing.xl }}
            contentContainerStyle={{ gap: spacing.lg }}
          >
            {matches.map((m) => (
              <View key={m.id} style={styles.match}>
                <Avatar
                  name={m.name}
                  size={62}
                  ring
                  online={m.online}
                  colors={[m.gradient[0], m.gradient[1]]}
                />
                <Text variant="caption" style={{ marginTop: 6 }}>
                  {m.name}
                </Text>
              </View>
            ))}
          </ScrollView>
        </>
      ) : null}
      <FlatList
        data={conversations}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ paddingBottom: 120, flexGrow: 1 }}
        ItemSeparatorComponent={() => (
          <View
            style={{
              height: StyleSheet.hairlineWidth,
              backgroundColor: colors.border,
              marginStart: 76,
            }}
          />
        )}
        renderItem={({ item }) => (
          <PressableScale
            scaleTo={0.985}
            accessibilityLabel={item.name}
            style={[styles.row, { paddingVertical: spacing.md }]}
          >
            <Avatar name={item.name} size={56} online={item.online} />
            <View style={[styles.flex, { marginStart: spacing.md }]}>
              <View style={styles.between}>
                <Text variant="bodyStrong">{item.name}</Text>
                <Text variant="caption" tone="muted">
                  {item.time}
                </Text>
              </View>
              <View style={[styles.between, { marginTop: 2 }]}>
                <Text
                  variant="footnote"
                  tone={item.unread ? 'primary' : 'muted'}
                  numberOfLines={1}
                  style={styles.flex}
                >
                  {item.preview}
                </Text>
                {item.unread ? (
                  <View style={[styles.unread, { backgroundColor: colors.accent }]}>
                    <Text variant="caption" tone="onBrand">
                      {item.unread}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </PressableScale>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="chatbubbles-outline"
            title={t('messages.emptyTitle')}
            body={t('messages.emptyBody')}
          />
        }
      />
    </Screen>
  );
}

export default function MessagesScreen() {
  const enabled = useMessagingEnabled();
  return enabled ? <Inbox /> : <MessagesPreview />;
}

function ConversationRow({ item }: { item: Conversation }) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const typing = useRealtimeState((s) => !!s.typing[item.id]);
  const muted = isMuted(item.mutedUntil);
  const last = item.lastMessage;
  const preview = typing
    ? t('chat.typing')
    : last
      ? `${last.senderId && last.senderId !== item.peer.userId ? t('chat.you') : ''}${messagePreview(last, t)}`
      : t('chat.startHint');
  return (
    <PressableScale
      scaleTo={0.985}
      accessibilityLabel={t('chat.openWith', {
        name: item.peer.displayName,
        count: item.unreadCount,
      })}
      onPress={() => router.push({ pathname: '/chat/[id]', params: { id: item.id } })}
      style={[styles.row, { paddingVertical: spacing.md }]}
    >
      <Avatar name={item.peer.displayName} size={56} online={item.peer.activity === 'online'} />
      <View style={[styles.flex, { marginStart: spacing.md }]}>
        <View style={styles.between}>
          <Text variant="bodyStrong" numberOfLines={1} style={styles.flex}>
            {item.peer.displayName}
            {muted ? ' 🔕' : ''}
          </Text>
          {last ? (
            <Text variant="caption" tone="muted">
              {timeAgo(last.createdAt, t)}
            </Text>
          ) : null}
        </View>
        <View style={[styles.between, { marginTop: 2 }]}>
          <Text
            variant="footnote"
            tone={typing ? 'accent' : item.unreadCount ? 'primary' : 'muted'}
            numberOfLines={1}
            style={styles.flex}
          >
            {preview}
          </Text>
          {item.unreadCount ? (
            <View
              style={[styles.unread, { backgroundColor: muted ? colors.textMuted : colors.accent }]}
            >
              <Text variant="caption" tone="onBrand">
                {item.unreadCount > 99 ? '99+' : item.unreadCount}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </PressableScale>
  );
}

function Inbox() {
  const { t } = useTranslation();
  const { colors, spacing, radii, typography } = useTheme();
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim().length >= 2 ? query.trim() : ''), 300);
    return () => clearTimeout(id);
  }, [query]);
  const list = useInfiniteQuery({
    queryKey: [...MESSAGING_KEY, 'list', { archived, q }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.messaging.conversations({ cursor: pageParam, archived, q }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = (list.data?.pages ?? []).flatMap((p) => p.items);
  const calls = useCallAvailability();

  return (
    <Screen>
      <TopBar
        title={t('messages.title')}
        right={
          calls.any ? (
            <PressableScale
              onPress={() => router.push('/calls')}
              accessibilityRole="button"
              accessibilityLabel={t('calls.title')}
              hitSlop={8}
            >
              <Ionicons name="call-outline" size={24} color={colors.textPrimary} />
            </PressableScale>
          ) : null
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
          value={query}
          onChangeText={setQuery}
          placeholder={t('messages.searchPlaceholder')}
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            { color: colors.textPrimary, fontFamily: typography.fontFamily.body },
          ]}
          accessibilityLabel={t('messages.searchPlaceholder')}
        />
      </View>
      <View style={[styles.row, { gap: spacing.sm, marginBottom: spacing.sm }]}>
        <Chip label={t('messages.chats')} selected={!archived} onPress={() => setArchived(false)} />
        <Chip
          label={t('messages.archived')}
          selected={archived}
          onPress={() => setArchived(true)}
        />
      </View>
      {list.isError ? (
        <ErrorState
          title={describeError(list.error, t).message}
          actionLabel={t('common.retry')}
          onAction={() => void list.refetch()}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.id}
          refreshing={list.isRefetching}
          onRefresh={() => void list.refetch()}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
          }}
          contentContainerStyle={{ paddingBottom: 120, flexGrow: 1 }}
          ItemSeparatorComponent={() => (
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: colors.border,
                marginStart: 76,
              }}
            />
          )}
          renderItem={({ item }) => <ConversationRow item={item} />}
          ListEmptyComponent={
            list.isLoading ? undefined : (
              <EmptyState
                icon="chatbubbles-outline"
                title={
                  q
                    ? t('messages.noResults')
                    : archived
                      ? t('messages.noArchived')
                      : t('messages.emptyTitle')
                }
                body={q || archived ? undefined : t('messages.emptyBody')}
              />
            )
          }
        />
      )}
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
  match: { alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  unread: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    marginStart: 8,
  },
});
