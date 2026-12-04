import type { Relationship } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { Button, GlassCard, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { DISCOVER_KEY } from '@/lib/discover';
import { useMessagingEnabled } from '@/lib/messaging';
import { useTheme } from '@/theme/ThemeProvider';

/** Follow, favourite, friend and message-request actions for another member. */
export function ConnectActions({ userId, name }: { userId: string; name: string }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const qc = useQueryClient();
  const key = [...DISCOVER_KEY, 'relationship', userId];
  const rel = useQuery({ queryKey: key, queryFn: () => api.discover.relationship(userId) });
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  const messagingOn = useMessagingEnabled();

  const run = async (id: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(id);
    setMessage(null);
    try {
      await action();
      if (done) setMessage(done);
      await qc.invalidateQueries({ queryKey: DISCOVER_KEY });
    } catch (err) {
      setMessage(describeError(err, t).message);
    } finally {
      setBusy(null);
    }
  };

  const r: Relationship | undefined = rel.data;
  if (!r) return null;

  const friendButton = () => {
    switch (r.friendship) {
      case 'friends':
        return (
          <Button
            label={t('connect.friends')}
            icon="people"
            variant="secondary"
            size="sm"
            loading={busy === 'friend'}
            onPress={() => void run('friend', () => api.discover.unfriend(userId))}
            accessibilityHint={t('connect.unfriendHint')}
          />
        );
      case 'incoming':
        return (
          <Button
            label={t('connect.acceptFriend')}
            icon="person-add"
            size="sm"
            loading={busy === 'friend'}
            onPress={() =>
              void run('friend', () =>
                api.discover.respondFriendRequest(r.friendRequestId!, 'accept'),
              )
            }
          />
        );
      case 'outgoing':
        return (
          <Button
            label={t('connect.requestSent')}
            icon="time-outline"
            variant="outline"
            size="sm"
            loading={busy === 'friend'}
            onPress={() =>
              void run('friend', () =>
                api.discover.respondFriendRequest(r.friendRequestId!, 'cancel'),
              )
            }
            accessibilityHint={t('connect.cancelHint')}
          />
        );
      default:
        return (
          <Button
            label={t('connect.addFriend')}
            icon="person-add-outline"
            variant="outline"
            size="sm"
            disabled={!r.canSendFriendRequest}
            loading={busy === 'friend'}
            onPress={() => void run('friend', () => api.discover.sendFriendRequest(userId))}
          />
        );
    }
  };

  const mr = r.messageRequest;
  const messageStatus = mr
    ? mr.status === 'accepted'
      ? t('connect.messageAccepted')
      : mr.status === 'pending' && mr.direction === 'outgoing'
        ? t('connect.messagePending')
        : mr.status === 'pending'
          ? t('connect.messageIncoming')
          : null
    : null;

  return (
    <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg }}>
      <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.md }}>
        {t('connect.counts', { followers: r.followers, following: r.followingCount })}
        {r.followsYou ? ` · ${t('connect.followsYou')}` : ''}
      </Text>
      <View style={[styles.wrap, { gap: spacing.sm }]}>
        <Button
          label={r.following ? t('connect.following') : t('connect.follow')}
          icon={r.following ? 'checkmark' : 'add'}
          variant={r.following ? 'secondary' : 'primary'}
          size="sm"
          loading={busy === 'follow'}
          onPress={() =>
            void run('follow', () =>
              r.following ? api.discover.unfollow(userId) : api.discover.follow(userId),
            )
          }
        />
        <Button
          label={r.favourite ? t('connect.favourited') : t('connect.favourite')}
          icon={r.favourite ? 'star' : 'star-outline'}
          variant="outline"
          size="sm"
          loading={busy === 'fav'}
          onPress={() =>
            void run('fav', () =>
              r.favourite ? api.discover.unfavourite(userId) : api.discover.favourite(userId),
            )
          }
        />
        {friendButton()}
      </View>

      <View style={{ marginTop: spacing.md }}>
        {messagingOn && (r.matched || r.friendship === 'friends' || mr?.status === 'accepted') ? (
          <Button
            label={t('chat.message')}
            icon="chatbubble-ellipses"
            size="sm"
            loading={busy === 'chat'}
            onPress={() =>
              void run('chat', async () => {
                const c = await api.messaging.open(userId);
                router.push({ pathname: '/chat/[id]', params: { id: c.id } });
              })
            }
          />
        ) : r.matched ? (
          <Text variant="caption" tone="muted">
            {t('connect.matchedHint')}
          </Text>
        ) : messageStatus ? (
          <Text variant="caption" tone="muted">
            {messageStatus}
          </Text>
        ) : composing ? (
          <View>
            <TextField
              label={t('connect.messageLabel', { name })}
              value={draft}
              onChangeText={setDraft}
              maxLength={300}
              multiline
              placeholder={t('connect.messagePlaceholder')}
            />
            <Text variant="caption" tone="muted" style={{ marginBottom: spacing.sm }}>
              {t('connect.messageHint')}
            </Text>
            <Button
              label={t('connect.sendRequest')}
              icon="paper-plane-outline"
              size="sm"
              disabled={draft.trim().length === 0}
              loading={busy === 'message'}
              onPress={() =>
                void run(
                  'message',
                  async () => {
                    await api.discover.sendMessageRequest(userId, draft.trim());
                    setComposing(false);
                    setDraft('');
                  },
                  t('connect.requestSentToast'),
                )
              }
            />
          </View>
        ) : (
          <Button
            label={t('connect.messageRequest')}
            icon="chatbubble-ellipses-outline"
            variant="outline"
            size="sm"
            disabled={!r.canSendMessageRequest}
            onPress={() => setComposing(true)}
          />
        )}
        {!r.matched && !messageStatus && !r.canSendMessageRequest ? (
          <Text variant="caption" tone="muted" style={{ marginTop: spacing.xs }}>
            {t('connect.messageClosed')}
          </Text>
        ) : null}
      </View>
      <FormMessage text={message} tone="secondary" />
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
});
