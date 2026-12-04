import { Ionicons } from '@expo/vector-icons';
import type { FriendRequestItem, MessageRequestItem, PersonSummary } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PersonTile } from '@/components/discover/PersonTile';
import {
  Avatar,
  Button,
  Chip,
  EmptyState,
  GlassCard,
  ListGroup,
  ListItem,
  Screen,
  Skeleton,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { DISCOVER_KEY, useDiscoverEnabled } from '@/lib/discover';
import { useMessagingEnabled } from '@/lib/messaging';
import { useTheme } from '@/theme/ThemeProvider';

const TABS = ['visitors', 'requests', 'friends', 'following', 'followers', 'favourites'] as const;
type Tab = (typeof TABS)[number];
type ListTab = Exclude<Tab, 'visitors' | 'requests'>;

const openMember = (userId: string) =>
  router.push({ pathname: '/member/[userId]', params: { userId } });

function Grid({ people, empty }: { people: PersonSummary[]; empty: string }) {
  const { spacing } = useTheme();
  if (people.length === 0) {
    return (
      <GlassCard style={{ padding: spacing.lg }}>
        <Text variant="body" tone="secondary">
          {empty}
        </Text>
      </GlassCard>
    );
  }
  return (
    <View style={[styles.grid, { gap: spacing.sm }]}>
      {people.map((p) => (
        <View key={p.userId} style={styles.third}>
          <PersonTile person={p} onPress={() => openMember(p.userId)} />
        </View>
      ))}
    </View>
  );
}

function PeopleList({ list }: { list: ListTab }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: [...DISCOVER_KEY, 'people', list],
    queryFn: () => api.discover.people(list),
  });
  if (q.isLoading) return <Skeleton height={160} />;
  return <Grid people={q.data?.items ?? []} empty={t(`connections.empty.${list}`)} />;
}

function Visitors() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const q = useQuery({ queryKey: [...DISCOVER_KEY, 'visitors'], queryFn: api.discover.visitors });
  if (q.isLoading) return <Skeleton height={160} />;
  const v = q.data;
  if (v && !v.sharing) {
    return (
      <ListGroup>
        <ListItem
          icon="eye-off-outline"
          title={t('connections.visitorsOffTitle')}
          subtitle={t('connections.visitorsOffBody')}
          onPress={() => router.push('/discover-settings')}
        />
      </ListGroup>
    );
  }
  return (
    <View style={{ gap: spacing.md }}>
      <Text variant="body" tone="secondary">
        {t('connections.visitorsCount', { count: v?.total ?? 0 })}
      </Text>
      <Grid people={v?.items ?? []} empty={t('connections.empty.visitors')} />
      {v && v.locked > 0 ? (
        <ListGroup>
          <ListItem
            icon="lock-closed-outline"
            title={t('connections.visitorsLocked', { count: v.locked })}
            subtitle={t('connections.visitorsLockedBody')}
            onPress={() => router.push('/subscription')}
          />
        </ListGroup>
      ) : null}
    </View>
  );
}

function RequestRow({
  person,
  body,
  onAccept,
  onDecline,
}: {
  person: PersonSummary;
  body?: string;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  return (
    <GlassCard style={{ padding: spacing.md, marginBottom: spacing.sm }}>
      <View style={[styles.row, { gap: spacing.md }]}>
        <Avatar name={person.displayName} size={44} />
        <View style={styles.flex}>
          <Text variant="bodyStrong" onPress={() => openMember(person.userId)}>
            {person.displayName}, {person.age}
          </Text>
          {body ? (
            <Text variant="body" tone="secondary" numberOfLines={3}>
              “{body}”
            </Text>
          ) : null}
        </View>
      </View>
      <View style={[styles.row, { gap: spacing.sm, marginTop: spacing.md }]}>
        <View style={styles.flex}>
          <Button
            label={t('connections.decline')}
            variant="outline"
            size="sm"
            onPress={onDecline}
          />
        </View>
        <View style={styles.flex}>
          <Button label={t('connections.accept')} size="sm" onPress={onAccept} />
        </View>
      </View>
    </GlassCard>
  );
}

function Requests() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const messagingOn = useMessagingEnabled();
  const friends = useQuery({
    queryKey: [...DISCOVER_KEY, 'friend-requests'],
    queryFn: () => api.discover.friendRequests('incoming'),
  });
  const messages = useQuery({
    queryKey: [...DISCOVER_KEY, 'message-requests'],
    queryFn: () => api.discover.messageRequests('incoming'),
  });
  const act = (run: Promise<void>, done?: string) =>
    run.then(
      () => {
        setMessage(done ?? null);
        void qc.invalidateQueries({ queryKey: DISCOVER_KEY });
      },
      (err: unknown) => setMessage(describeError(err, t).message),
    );

  if (friends.isLoading || messages.isLoading) return <Skeleton height={160} />;
  const fr: FriendRequestItem[] = friends.data ?? [];
  const mr: MessageRequestItem[] = messages.data ?? [];
  return (
    <View>
      <FormMessage text={message} tone="secondary" />
      <Text variant="subtitle" style={{ marginBottom: spacing.sm }}>
        {t('connections.messageRequests')}
      </Text>
      <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>
        {t('connections.messageRequestsHint')}
      </Text>
      {mr.length === 0 ? (
        <Text variant="body" tone="secondary" style={{ marginBottom: spacing.lg }}>
          {t('connections.empty.messageRequests')}
        </Text>
      ) : (
        mr.map((r) => (
          <RequestRow
            key={r.id}
            person={r.person}
            body={r.body}
            onAccept={() =>
              void act(
                api.discover.respondMessageRequest(r.id, 'accept').then(async () => {
                  // Accepting starts the chat with their first message in it.
                  if (!messagingOn) return;
                  const c = await api.messaging.open(r.person.userId);
                  router.push({ pathname: '/chat/[id]', params: { id: c.id } });
                }),
                t('connections.messageAccepted'),
              )
            }
            onDecline={() => void act(api.discover.respondMessageRequest(r.id, 'decline'))}
          />
        ))
      )}
      <Text variant="subtitle" style={{ marginBottom: spacing.sm, marginTop: spacing.md }}>
        {t('connections.friendRequests')}
      </Text>
      {fr.length === 0 ? (
        <Text variant="body" tone="secondary">
          {t('connections.empty.friendRequests')}
        </Text>
      ) : (
        fr.map((r) => (
          <RequestRow
            key={r.id}
            person={r.person}
            onAccept={() => void act(api.discover.respondFriendRequest(r.id, 'accept'))}
            onDecline={() => void act(api.discover.respondFriendRequest(r.id, 'decline'))}
          />
        ))
      )}
    </View>
  );
}

/** Visitors, requests, friends, follows and favourites. */
export default function Connections() {
  const { t } = useTranslation();
  const { spacing, colors } = useTheme();
  const enabled = useDiscoverEnabled();
  const [tab, setTab] = useState<Tab>('visitors');

  return (
    <Screen>
      <ScreenHeader title={t('connections.title')} />
      {!enabled ? (
        <EmptyState
          icon="people-outline"
          title={t('discover.comingSoonTitle')}
          body={t('discover.comingSoonBody')}
        />
      ) : (
        <FlatList
          data={[tab]}
          keyExtractor={(k) => k}
          ListHeaderComponent={
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: spacing.sm }}
              style={{ marginBottom: spacing.lg }}
            >
              {TABS.map((k) => (
                <Chip
                  key={k}
                  label={t(`connections.tabs.${k}`)}
                  selected={tab === k}
                  onPress={() => setTab(k)}
                />
              ))}
            </ScrollView>
          }
          renderItem={({ item }) =>
            item === 'visitors' ? (
              <Visitors />
            ) : item === 'requests' ? (
              <Requests />
            ) : (
              <PeopleList list={item} />
            )
          }
          contentContainerStyle={{ paddingBottom: spacing.xxl }}
          ListFooterComponent={
            <View style={[styles.row, { gap: 6, marginTop: spacing.lg }]}>
              <Ionicons name="lock-closed-outline" size={14} color={colors.textMuted} />
              <Text variant="caption" tone="muted" style={styles.flex}>
                {t('connections.privacyNote')}
              </Text>
            </View>
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  third: { width: '31.5%' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
