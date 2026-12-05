import type { ChatMessage, Conversation } from '@minglo/types';
import type { MessageReactionEmoji, SendMessageInput, StickerId } from '@minglo/validation';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  I18nManager,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Composer, type OutgoingMedia } from '@/components/chat/Composer';
import { MessageActions, MessageReportPanel } from '@/components/chat/MessageActions';
import { GiftSheet } from '@/components/gifts/GiftSheet';
import { MessageBubble, type Tick } from '@/components/chat/MessageBubble';
import {
  Avatar,
  EmptyState,
  ErrorState,
  IconButton,
  ListItem,
  PressableScale,
  Screen,
  Skeleton,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { startCall, useCallAvailability } from '@/lib/calls';
import { useWallet } from '@/lib/coins';
import { imageContentType, uploadLocalFile } from '@/lib/media';
import {
  MESSAGING_KEY,
  conversationKey,
  flattenMessages,
  highestSeq,
  isMuted,
  messagesKey,
  patchConversation,
  upsertMessages,
  usePeerTyping,
  type MessagesData,
} from '@/lib/messaging';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

interface Pending {
  clientId: string;
  input: Omit<SendMessageInput, 'clientId' | 'mediaUploadId'>;
  media?: OutgoingMedia;
  uploadId?: string;
  status: 'sending' | 'failed';
  preview: ChatMessage;
}

function tickFor(m: ChatMessage, c: Conversation | undefined): Tick {
  if (!m.mine || !c) return null;
  if (c.peerReadSeq !== null && m.seq <= c.peerReadSeq) return 'read';
  if (m.seq <= c.peerDeliveredSeq) return 'delivered';
  return 'sent';
}

export default function ChatScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { spacing, colors, radii } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = String(id);
  const myId = useSession((s) => s.user?.id ?? null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [selected, setSelected] = useState<ChatMessage | null>(null);
  const [reporting, setReporting] = useState<ChatMessage | null>(null);
  const [menu, setMenu] = useState(false);
  const [giftSheet, setGiftSheet] = useState(false);
  const giftsOn = useWallet().data?.gifts.available === true;
  const callsAvailable = useCallAvailability();
  const [calling, setCalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const lastRead = useRef(0);

  const conversation = useQuery({
    queryKey: conversationKey(conversationId),
    queryFn: () => api.messaging.get(conversationId),
    retry: false,
  });
  const messages = useInfiniteQuery({
    queryKey: messagesKey(conversationId),
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api.messaging.messages(conversationId, { before: pageParam, limit: 40 }),
    getNextPageParam: (last) => (last.hasMore ? (last.nextBefore ?? undefined) : undefined),
    enabled: conversation.isSuccess,
    staleTime: Infinity,
  });
  const c = conversation.data;
  const typing = usePeerTyping(conversationId);

  const items = useMemo(() => {
    const sent = flattenMessages(messages.data as MessagesData | undefined);
    const local = pending.map((p) => p.preview).reverse();
    return [...local, ...sent];
  }, [messages.data, pending]);

  // Marks everything visible as read while this chat is on screen.
  const markRead = useCallback(() => {
    const top = highestSeq(messages.data as MessagesData | undefined);
    if (!focused.current || top <= lastRead.current) return;
    lastRead.current = top;
    void api.messaging
      .receipts(conversationId, { deliveredSeq: top, readSeq: top })
      .then(() => {
        patchConversation(qc, conversationId, (x) => ({ ...x, unreadCount: 0 }));
        void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'unread'] });
      })
      .catch(() => {
        lastRead.current = 0;
      });
  }, [conversationId, messages.data, qc]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      markRead();
      return () => {
        focused.current = false;
      };
    }, [markRead]),
  );
  useEffect(markRead, [markRead]);

  const deliver = async (p: Pending) => {
    setPending((all) =>
      all.map((x) => (x.clientId === p.clientId ? { ...x, status: 'sending' } : x)),
    );
    try {
      let uploadId = p.uploadId;
      if (p.media && !uploadId) {
        const m = p.media;
        uploadId =
          m.kind === 'photo'
            ? await uploadLocalFile('photo', m.uri, imageContentType(m.mime))
            : m.kind === 'video'
              ? await uploadLocalFile(
                  'video',
                  m.uri,
                  m.mime === 'video/quicktime' ? 'video/quicktime' : 'video/mp4',
                )
              : await uploadLocalFile('voice', m.uri, 'audio/mp4');
        const done = uploadId;
        setPending((all) =>
          all.map((x) => (x.clientId === p.clientId ? { ...x, uploadId: done } : x)),
        );
      }
      const message = await api.messaging.send(conversationId, {
        ...p.input,
        clientId: p.clientId,
        ...(uploadId ? { mediaUploadId: uploadId } : {}),
      });
      upsertMessages(qc, conversationId, [message]);
      setPending((all) => all.filter((x) => x.clientId !== p.clientId));
      void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
    } catch (err) {
      setError(describeError(err, t).message);
      setPending((all) =>
        all.map((x) => (x.clientId === p.clientId ? { ...x, status: 'failed' } : x)),
      );
    }
  };

  const queue = (input: Pending['input'], media?: OutgoingMedia) => {
    setError(null);
    const clientId = Crypto.randomUUID();
    const preview: ChatMessage = {
      id: clientId,
      conversationId,
      seq: Number.MAX_SAFE_INTEGER,
      senderId: myId,
      kind: input.kind,
      body: input.body ?? null,
      sticker: input.sticker ?? null,
      media: media
        ? {
            url: media.kind === 'voice' ? media.uri : media.uri,
            width: null,
            height: null,
            durationMs: media.kind === 'voice' ? media.durationMs : null,
            status: 'pending',
          }
        : null,
      replyTo: replyTo
        ? {
            id: replyTo.id,
            senderId: replyTo.senderId,
            kind: replyTo.kind,
            preview: replyTo.body,
          }
        : null,
      reactions: [],
      mine: true,
      deleted: false,
      createdAt: new Date().toISOString(),
    };
    const p: Pending = {
      clientId,
      input: { ...input, ...(replyTo ? { replyToId: replyTo.id } : {}) },
      media,
      status: 'sending',
      preview,
    };
    setReplyTo(null);
    setPending((all) => [...all, p]);
    void deliver(p);
  };

  const react = async (m: ChatMessage, emoji: MessageReactionEmoji | null) => {
    setSelected(null);
    try {
      const next = emoji
        ? await api.messaging.react(m.id, emoji)
        : await api.messaging.unreact(m.id);
      upsertMessages(qc, conversationId, [next]);
    } catch (err) {
      setError(describeError(err, t).message);
    }
  };

  const unsend = (m: ChatMessage) => {
    setSelected(null);
    Alert.alert(t('chat.unsendTitle'), t('chat.unsendBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.unsend'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.messaging.unsend(m.id);
            upsertMessages(qc, conversationId, [
              { ...m, deleted: true, body: null, media: null, sticker: null, reactions: [] },
            ]);
          } catch (err) {
            setError(describeError(err, t).message);
          }
        },
      },
    ]);
  };

  const leave = () => {
    void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/messages');
  };

  const settings = async (body: { archived?: boolean; muteMinutes?: number }) => {
    setMenu(false);
    try {
      const next = await api.messaging.update(conversationId, body);
      qc.setQueryData(conversationKey(conversationId), next);
      void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
      if (body.archived) leave();
    } catch (err) {
      setError(describeError(err, t).message);
    }
  };

  const confirm = (title: string, body: string, action: string, run: () => Promise<unknown>) => {
    setMenu(false);
    Alert.alert(title, body, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: action,
        style: 'destructive',
        onPress: () => {
          run().then(leave, (err: unknown) => setError(describeError(err, t).message));
        },
      },
    ]);
  };

  if (conversation.isLoading) {
    return (
      <Screen>
        <ScreenHeader title={t('chat.title')} />
        <Skeleton height={64} radius={radii.lg} />
      </Screen>
    );
  }
  if (!c) {
    return (
      <Screen>
        <ScreenHeader title={t('chat.title')} />
        <ErrorState
          title={
            conversation.error ? describeError(conversation.error, t).message : t('chat.notFound')
          }
          actionLabel={t('common.back')}
          onAction={leave}
        />
      </Screen>
    );
  }

  const placeCall = async (kind: 'audio' | 'video') => {
    if (calling) return;
    setCalling(true);
    try {
      await startCall(c.id, kind);
    } catch (err) {
      Alert.alert(t('call.failedTitle'), describeError(err, t).message);
    } finally {
      setCalling(false);
    }
  };

  const muted = isMuted(c.mutedUntil);
  const status = typing
    ? t('chat.typing')
    : c.peer.activity === 'online'
      ? t('chat.online')
      : c.peer.available
        ? null
        : t('chat.unavailable');
  const myReaction = selected?.reactions.find((r) => r.userId === myId)?.emoji ?? null;

  return (
    <Screen keyboard padded={false} edges={['top', 'bottom']}>
      <View style={[styles.header, { paddingHorizontal: spacing.md, gap: spacing.sm }]}>
        <IconButton
          icon={I18nManager.isRTL ? 'arrow-forward' : 'arrow-back'}
          accessibilityLabel={t('common.back')}
          onPress={leave}
        />
        <PressableScale
          style={[styles.flex, styles.row, { gap: spacing.sm }]}
          accessibilityLabel={t('chat.viewProfile', { name: c.peer.displayName })}
          onPress={() =>
            router.push({ pathname: '/member/[userId]', params: { userId: c.peer.userId } })
          }
        >
          <Avatar name={c.peer.displayName} size={40} online={c.peer.activity === 'online'} />
          <View style={styles.flex}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {c.peer.displayName}
              {muted ? ' 🔕' : ''}
            </Text>
            {status ? (
              <Text variant="caption" tone={typing ? 'accent' : 'muted'}>
                {status}
              </Text>
            ) : null}
          </View>
        </PressableScale>
        {callsAvailable.audio && c.canMessage ? (
          <IconButton
            icon="call-outline"
            accessibilityLabel={t('call.startAudio', { name: c.peer.displayName })}
            onPress={() => void placeCall('audio')}
          />
        ) : null}
        {callsAvailable.video && c.canMessage ? (
          <IconButton
            icon="videocam-outline"
            accessibilityLabel={t('call.startVideo', { name: c.peer.displayName })}
            onPress={() => void placeCall('video')}
          />
        ) : null}
        {giftsOn && c.canMessage ? (
          <IconButton
            icon="gift-outline"
            accessibilityLabel={t('gifts.sendTo', { name: c.peer.displayName })}
            onPress={() => setGiftSheet(true)}
          />
        ) : null}
        <IconButton
          icon="ellipsis-vertical"
          accessibilityLabel={t('chat.options')}
          onPress={() => setMenu(true)}
        />
      </View>

      {reporting ? (
        <MessageReportPanel
          message={reporting}
          peerName={c.peer.displayName}
          onDone={() => setReporting(null)}
          onBlocked={leave}
        />
      ) : null}

      <FlatList
        inverted
        data={items}
        keyExtractor={(m) => m.id}
        style={styles.flex}
        contentContainerStyle={{ padding: spacing.md }}
        onEndReachedThreshold={0.3}
        onEndReached={() => {
          if (messages.hasNextPage && !messages.isFetchingNextPage) void messages.fetchNextPage();
        }}
        ListFooterComponent={
          messages.isFetchingNextPage ? <ActivityIndicator color={colors.primary} /> : undefined
        }
        ListHeaderComponent={
          typing ? (
            <Text variant="caption" tone="muted" style={{ marginTop: spacing.xs }}>
              {t('chat.typingNamed', { name: c.peer.displayName })}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          messages.isLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <View style={styles.flip}>
              <EmptyState
                icon="chatbubble-ellipses-outline"
                title={t('chat.emptyTitle', { name: c.peer.displayName })}
                body={t('chat.emptyBody')}
              />
            </View>
          )
        }
        renderItem={({ item }) => {
          const p = pending.find((x) => x.clientId === item.id);
          return (
            <MessageBubble
              message={item}
              tick={p ? p.status : tickFor(item, c)}
              onLongPress={p ? undefined : () => setSelected(item)}
              onRetry={p ? () => void deliver(p) : undefined}
            />
          );
        }}
      />
      <FormMessage text={error} />
      <Composer
        conversationId={conversationId}
        disabled={!c.canMessage}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSendText={(body) => queue({ kind: 'text', body })}
        onSendSticker={(sticker: StickerId) => queue({ kind: 'sticker', sticker })}
        onSendMedia={(media) => queue({ kind: media.kind }, media)}
        onError={setError}
      />

      <MessageActions
        message={selected}
        myReaction={myReaction}
        onClose={() => setSelected(null)}
        onReact={(emoji) => selected && void react(selected, emoji)}
        onReply={() => {
          setReplyTo(selected);
          setSelected(null);
        }}
        onUnsend={() => selected && unsend(selected)}
        onReport={() => {
          setReporting(selected);
          setSelected(null);
        }}
      />

      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable
          style={[styles.backdrop, { backgroundColor: colors.overlay }]}
          onPress={() => setMenu(false)}
          accessibilityLabel={t('common.cancel')}
        >
          <Pressable
            style={{
              backgroundColor: colors.surfaceElevated,
              borderRadius: radii.xl,
              padding: spacing.lg,
            }}
          >
            <ListItem
              icon={muted ? 'notifications-outline' : 'notifications-off-outline'}
              title={muted ? t('chat.unmute') : t('chat.mute')}
              onPress={() => void settings({ muteMinutes: muted ? 0 : -1 })}
            />
            <ListItem
              icon="archive-outline"
              title={c.archived ? t('chat.unarchive') : t('chat.archive')}
              onPress={() => void settings({ archived: !c.archived })}
            />
            <ListItem
              icon="trash-outline"
              title={t('chat.deleteChat')}
              destructive
              onPress={() =>
                confirm(
                  t('chat.deleteChatTitle'),
                  t('chat.deleteChatBody'),
                  t('chat.deleteChat'),
                  () => api.messaging.clear(conversationId),
                )
              }
            />
            <ListItem
              icon="ban-outline"
              title={t('chat.block', { name: c.peer.displayName })}
              destructive
              onPress={() =>
                confirm(
                  t('chat.blockTitle', { name: c.peer.displayName }),
                  t('chat.blockBody'),
                  t('chat.blockConfirm'),
                  () => api.safety.block(c.peer.userId),
                )
              }
            />
          </Pressable>
        </Pressable>
      </Modal>
      {giftsOn ? (
        <GiftSheet
          visible={giftSheet}
          onClose={() => setGiftSheet(false)}
          recipientId={c.peer.userId}
          recipientName={c.peer.displayName}
          context="chat"
          contextId={conversationId}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  backdrop: { flex: 1, justifyContent: 'flex-end', padding: 12 },
  // Inverted lists flip their empty component too.
  flip: { transform: [{ scaleY: -1 }] },
});
