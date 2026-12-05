import { Ionicons } from '@expo/vector-icons';
import type { LiveJoin } from '@minglo/types';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { RtcSurfaceView } from 'react-native-agora';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MessageReportPanel } from '@/components/chat/MessageActions';
import { GiftBurst } from '@/components/gifts/GiftBurst';
import { GiftSheet } from '@/components/gifts/GiftSheet';
import { FloatingHearts } from '@/components/live/FloatingHearts';
import { HostPanel } from '@/components/live/HostPanel';
import { Avatar, Button, LiveBadge, PressableScale, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useWallet } from '@/lib/coins';
import { LIVE_KEY, createHeartBatcher, formatCount, useLiveRoom } from '@/lib/live';
import { joinLiveRoom, leaveLiveRoom } from '@/lib/messaging';
import { type LinkState, liveEngine } from '@/lib/rtc';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

function RoundIcon({
  icon,
  label,
  onPress,
  active,
  badge,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  active?: boolean;
  badge?: number;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      style={[styles.roundIcon, active ? styles.roundActive : null]}
    >
      <Ionicons name={icon} size={22} color={active ? '#111' : '#fff'} />
      {badge ? (
        <View style={styles.badge}>
          <Text variant="caption" tone="onBrand">
            {badge}
          </Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

/** A live room: host, viewer and guest views of one stream. Nothing is recorded. */
export default function LiveRoom() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { gradients, colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const streamId = String(id);
  const myId = useSession((s) => s.user?.id ?? null);
  const join = useLiveRoom((s) => (s.streamId === streamId ? s.join : null));
  const comments = useLiveRoom((s) => s.comments);
  const viewerCount = useLiveRoom((s) => s.viewerCount);
  const likeCount = useLiveRoom((s) => s.likeCount);
  const guests = useLiveRoom((s) => s.guests);
  const commentsEnabled = useLiveRoom((s) => s.commentsEnabled);
  const ended = useLiveRoom((s) => s.ended);
  const heartTick = useLiveRoom((s) => s.heartTick);
  const pending = useLiveRoom((s) => s.pendingRequests.length);

  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<LinkState>('idle');
  const [broadcasters, setBroadcasters] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [micMuted, setMicMuted] = useState(false);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [requested, setRequested] = useState(false);
  const [giftSheet, setGiftSheet] = useState(false);
  const giftsOn = useWallet().data?.gifts.available === true;
  const [panel, setPanel] = useState(false);
  const [reporting, setReporting] = useState(false);
  const connected = useRef(false);

  const role = join?.role ?? 'viewer';
  const isHost = role === 'host';
  const isFollowing = following ?? join?.stream.following ?? false;
  const hearts = useMemo(
    () => createHeartBatcher((count) => api.live.like(streamId, count)),
    [streamId],
  );

  const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/live'));

  const renewToken = () =>
    void api.live
      .token(streamId)
      .then((fresh) => {
        useLiveRoom.getState().setJoin(fresh);
        liveEngine.renewToken(fresh.rtc.token);
      })
      .catch(() => undefined);

  const connect = (j: LiveJoin) => {
    if (connected.current || j.stream.status !== 'live') return;
    connected.current = true;
    liveEngine.join(j, {
      onLinkState: setLink,
      onBroadcasters: setBroadcasters,
      onTokenWillExpire: renewToken,
    });
    joinLiveRoom(streamId);
    void api.live
      .comments(streamId, { limit: 30 })
      .then((page) => useLiveRoom.getState().setComments([...page.items].reverse()))
      .catch(() => undefined);
  };

  // Join through the API (or reuse the host's join from Go Live), then the channel.
  useEffect(() => {
    let cancelled = false;
    const existing = useLiveRoom.getState();
    if (existing.streamId === streamId && existing.join) {
      connect(existing.join);
    } else {
      api.live
        .join(streamId)
        .then((j) => {
          if (cancelled) return;
          useLiveRoom.getState().enter(j);
          connect(j);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(describeError(err, t).message);
        });
    }
    return () => {
      cancelled = true;
      hearts.flush();
      if (connected.current) liveEngine.leave();
      connected.current = false;
      leaveLiveRoom(streamId);
      const was = useLiveRoom.getState();
      if (was.streamId === streamId && was.join?.role !== 'host') {
        void api.live.leave(streamId).catch(() => undefined);
      }
      useLiveRoom.getState().reset();
      void qc.invalidateQueries({ queryKey: LIVE_KEY });
    };
  }, [streamId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Heartbeat keeps the host's stream alive and this viewer counted.
  useEffect(() => {
    if (!join || ended) return;
    const timer = setInterval(() => {
      void api.live
        .heartbeat(streamId)
        .then((h) => {
          if (h.status !== 'live') {
            useLiveRoom.setState({ ended: { status: h.status, endReason: null } });
          } else if (isHost) {
            useLiveRoom.setState({ viewerCount: h.viewerCount });
          }
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [join, ended, isHost, streamId]);

  // React to the host's decisions and moderation from the realtime socket.
  useEffect(
    () =>
      useLiveRoom.subscribe((s, prev) => {
        if (s.streamId !== streamId) return;
        if (s.ended && !prev.ended && connected.current) {
          liveEngine.leave();
          connected.current = false;
        }
        if (s.guestDecision !== prev.guestDecision && s.guestDecision) {
          setRequested(false);
          if (s.guestDecision === 'accepted') {
            void api.live.token(streamId).then((fresh) => {
              useLiveRoom.getState().setJoin(fresh);
              liveEngine.setPublisher(true, fresh.rtc.token);
            });
          }
          useLiveRoom.setState({ guestDecision: null });
        }
        if (s.moderation !== prev.moderation && s.moderation) {
          const action = s.moderation;
          useLiveRoom.setState({ moderation: null });
          if (action === 'remove') {
            Alert.alert(t('liveRoom.removedTitle'), t('liveRoom.removedBody'));
            close();
          } else if (action === 'remove_guest') {
            void api.live.token(streamId).then((fresh) => {
              useLiveRoom.getState().setJoin(fresh);
              liveEngine.setPublisher(false, fresh.rtc.token);
            });
          } else if (s.join) {
            useLiveRoom.getState().setJoin({ ...s.join, muted: action === 'mute' });
          }
        }
      }),
    [streamId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const sendComment = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    try {
      const c = await api.live.comment(streamId, { body });
      const room = useLiveRoom.getState();
      if (!room.comments.some((x) => x.id === c.id)) room.setComments([...room.comments, c]);
    } catch (err) {
      setText(body);
      Alert.alert(t('liveRoom.actionFailed'), describeError(err, t).message);
    }
  };

  const tapHeart = () => {
    hearts.tap();
    useLiveRoom.setState((s) => ({ heartTick: s.heartTick + 1, likeCount: s.likeCount + 1 }));
  };

  const toggleFollow = async () => {
    const next = !isFollowing;
    setFollowing(next);
    try {
      if (next) await api.live.follow(streamId);
      else await api.live.unfollow(streamId);
    } catch {
      setFollowing(!next);
    }
  };

  const askToJoin = async () => {
    try {
      if (requested) {
        await api.live.leaveGuest(streamId);
        setRequested(false);
      } else {
        await api.live.requestGuest(streamId);
        setRequested(true);
      }
    } catch (err) {
      Alert.alert(t('liveRoom.actionFailed'), describeError(err, t).message);
    }
  };

  const endStream = () =>
    Alert.alert(t('liveRoom.endTitle'), t('liveRoom.endBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('liveRoom.end'),
        style: 'destructive',
        onPress: () =>
          void api.live
            .end(streamId)
            .then((s) =>
              useLiveRoom.setState({ ended: { status: s.status, endReason: s.endReason } }),
            )
            .catch((err: unknown) =>
              Alert.alert(t('liveRoom.actionFailed'), describeError(err, t).message),
            ),
      },
    ]);

  const menu = () =>
    Alert.alert(join?.stream.host.displayName ?? t('live.title'), undefined, [
      { text: t('liveRoom.report'), onPress: () => setReporting(true) },
      {
        text: t('liveRoom.viewProfile'),
        onPress: () =>
          join &&
          router.push({
            pathname: '/member/[userId]',
            params: { userId: join.stream.host.userId },
          }),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);

  if (error || !join) {
    return (
      <View style={[styles.flex, styles.center, { backgroundColor: colors.background }]}>
        <LinearGradient colors={gradients.night} style={StyleSheet.absoluteFill} />
        <Text variant="body" tone="onBrand" align="center" style={styles.pad}>
          {error ?? t('liveRoom.joining')}
        </Text>
        {error ? (
          <Button label={t('common.done')} variant="secondary" fullWidth={false} onPress={close} />
        ) : null}
      </View>
    );
  }

  const stream = join.stream;
  const hostVisible = isHost || broadcasters.includes(stream.hostUid);
  const amGuest = role === 'guest';
  const muted = join.muted;

  return (
    <View style={styles.flex}>
      <LinearGradient colors={gradients.night} style={StyleSheet.absoluteFill} />
      {!ended && hostVisible ? (
        <RtcSurfaceView
          canvas={{ uid: isHost ? 0 : stream.hostUid }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {!ended && !hostVisible ? (
        <View style={[StyleSheet.absoluteFill, styles.center]}>
          <Avatar name={stream.host.displayName} size={110} ring />
          <Text variant="footnote" tone="onBrand" style={styles.pad}>
            {link === 'reconnecting' ? t('liveRoom.reconnecting') : t('liveRoom.connecting')}
          </Text>
        </View>
      ) : null}

      <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
        {/* Host card and close */}
        <View style={styles.top}>
          <View style={styles.hostCard}>
            <Avatar name={stream.host.displayName} size={36} />
            <View style={styles.hostText}>
              <Text variant="bodyStrong" tone="onBrand" numberOfLines={1}>
                {stream.host.displayName}
                {stream.host.verified ? ' ✓' : ''}
              </Text>
              <Text variant="caption" tone="onBrand" numberOfLines={1} style={styles.dim}>
                {t('liveRoom.likes', { count: formatCount(likeCount) })}
              </Text>
            </View>
            {!isHost ? (
              <PressableScale
                onPress={() => void toggleFollow()}
                accessibilityRole="button"
                accessibilityLabel={isFollowing ? t('liveRoom.unfollow') : t('liveRoom.follow')}
                style={[styles.follow, isFollowing ? styles.following : null]}
              >
                <Text variant="caption" tone="onBrand">
                  {isFollowing ? t('liveRoom.followingLabel') : t('liveRoom.follow')}
                </Text>
              </PressableScale>
            ) : null}
          </View>
          <View style={styles.topRight}>
            <LiveBadge />
            <View
              style={styles.viewers}
              accessibilityLabel={t('liveRoom.viewers', { count: viewerCount })}
            >
              <Ionicons name="eye" size={13} color="#fff" />
              <Text variant="caption" tone="onBrand">
                {formatCount(viewerCount)}
              </Text>
            </View>
            {!isHost ? (
              <RoundIcon icon="ellipsis-horizontal" label={t('liveRoom.options')} onPress={menu} />
            ) : null}
            <RoundIcon
              icon="close"
              label={t('liveRoom.close')}
              onPress={isHost && !ended ? endStream : close}
            />
          </View>
        </View>
        <Text variant="footnote" tone="onBrand" numberOfLines={1} style={styles.title}>
          {stream.title}
        </Text>

        {/* Guests on screen */}
        {!ended && guests.length > 0 ? (
          <View style={styles.guests}>
            {guests.map((g) => (
              <View key={g.userId} style={styles.guestTile}>
                <RtcSurfaceView
                  canvas={{ uid: g.userId === myId ? 0 : g.uid }}
                  style={StyleSheet.absoluteFill}
                  zOrderMediaOverlay
                />
                <Text variant="caption" tone="onBrand" numberOfLines={1} style={styles.guestName}>
                  {g.displayName}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.flex} />

        {reporting ? (
          <MessageReportPanel
            liveId={streamId}
            peerName={stream.host.displayName}
            onDone={() => setReporting(false)}
            onBlocked={close}
          />
        ) : null}

        {/* Comments */}
        <FlatList
          style={styles.comments}
          data={[...comments].reverse()}
          inverted
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => (
            <PressableScale
              disabled={!isHost && item.user.userId !== myId}
              onLongPress={() =>
                void api.live.hideComment(streamId, item.id).catch(() => undefined)
              }
              accessibilityHint={isHost ? t('liveRoom.hideCommentHint') : undefined}
              style={styles.comment}
            >
              <Text variant="caption" tone="onBrand">
                <Text variant="caption" tone="onBrand" style={styles.commentName}>
                  {item.user.displayName}{' '}
                </Text>
                {item.body}
              </Text>
            </PressableScale>
          )}
        />

        {ended ? (
          <View style={[styles.endedCard, styles.center]}>
            <Text variant="title2" tone="onBrand">
              {ended.status === 'terminated' ? t('liveRoom.terminated') : t('liveRoom.ended')}
            </Text>
            <Button
              label={t('common.done')}
              variant="secondary"
              fullWidth={false}
              onPress={close}
            />
          </View>
        ) : (
          <View style={styles.bottom}>
            <TextInput
              value={text}
              onChangeText={setText}
              editable={!muted && (commentsEnabled || isHost)}
              placeholder={
                muted
                  ? t('liveRoom.youAreMuted')
                  : commentsEnabled || isHost
                    ? t('liveRoom.commentPlaceholder')
                    : t('liveRoom.commentsOff')
              }
              placeholderTextColor="rgba(255,255,255,0.6)"
              maxLength={200}
              onSubmitEditing={() => void sendComment()}
              returnKeyType="send"
              style={styles.input}
              accessibilityLabel={t('liveRoom.commentPlaceholder')}
            />
            {isHost || amGuest ? (
              <>
                <RoundIcon
                  icon={micMuted ? 'mic-off' : 'mic'}
                  label={micMuted ? t('call.unmute') : t('call.mute')}
                  active={micMuted}
                  onPress={() => {
                    liveEngine.setMuted(!micMuted);
                    setMicMuted(!micMuted);
                  }}
                />
                <RoundIcon
                  icon="camera-reverse"
                  label={t('call.flip')}
                  onPress={() => liveEngine.switchCamera()}
                />
              </>
            ) : null}
            {isHost ? (
              <>
                <RoundIcon
                  icon={commentsEnabled ? 'chatbubble' : 'chatbubble-outline'}
                  label={
                    commentsEnabled ? t('liveRoom.turnCommentsOff') : t('liveRoom.turnCommentsOn')
                  }
                  onPress={() =>
                    void api.live
                      .settings(streamId, { commentsEnabled: !commentsEnabled })
                      .then((s) => useLiveRoom.setState({ commentsEnabled: s.commentsEnabled }))
                      .catch(() => undefined)
                  }
                />
                <RoundIcon
                  icon="people"
                  label={t('liveRoom.hostTools')}
                  badge={pending}
                  onPress={() => setPanel(true)}
                />
              </>
            ) : amGuest ? (
              <RoundIcon
                icon="exit-outline"
                label={t('liveRoom.leaveSeat')}
                onPress={() =>
                  void api.live.leaveGuest(streamId).then(() =>
                    api.live.token(streamId).then((fresh) => {
                      useLiveRoom.getState().setJoin(fresh);
                      liveEngine.setPublisher(false, fresh.rtc.token);
                    }),
                  )
                }
              />
            ) : (
              <>
                <RoundIcon
                  icon={requested ? 'hand-left' : 'hand-left-outline'}
                  label={requested ? t('liveRoom.cancelRequest') : t('liveRoom.askToJoin')}
                  active={requested}
                  onPress={() => void askToJoin()}
                />
                {giftsOn ? (
                  <RoundIcon
                    icon="gift-outline"
                    label={t('liveRoom.gifts')}
                    onPress={() => setGiftSheet(true)}
                  />
                ) : null}
              </>
            )}
            <RoundIcon icon="heart" label={t('liveRoom.sendHeart')} onPress={tapHeart} />
          </View>
        )}
      </SafeAreaView>
      <FloatingHearts tick={heartTick} />
      <GiftBurst />
      {giftsOn && join && !isHost ? (
        <GiftSheet
          visible={giftSheet}
          onClose={() => setGiftSheet(false)}
          recipientId={join.stream.host.userId}
          recipientName={join.stream.host.displayName}
          context="live"
          contextId={streamId}
        />
      ) : null}
      {isHost ? (
        <HostPanel streamId={streamId} visible={panel} onClose={() => setPanel(false)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  pad: { margin: 16 },
  dim: { opacity: 0.8 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 8,
  },
  hostCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 24,
    padding: 4,
    paddingRight: 8,
    flexShrink: 1,
  },
  hostText: { flexShrink: 1, maxWidth: 140 },
  follow: {
    backgroundColor: '#FF4D6D',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  following: { backgroundColor: 'rgba(255,255,255,0.25)' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  viewers: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.35)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  title: { paddingHorizontal: 16, marginTop: 6, opacity: 0.85 },
  guests: { position: 'absolute', right: 12, top: 110, gap: 8 },
  guestTile: {
    width: 100,
    height: 140,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
    justifyContent: 'flex-end',
  },
  guestName: { padding: 4, backgroundColor: 'rgba(0,0,0,0.4)' },
  comments: { maxHeight: 220, paddingHorizontal: 12, flexGrow: 0 },
  comment: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginVertical: 2,
    maxWidth: '80%',
  },
  commentName: { fontWeight: '700', opacity: 0.85 },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 12 },
  input: {
    flex: 1,
    height: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    color: '#fff',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  roundIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  roundActive: { backgroundColor: '#fff' },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FF4D6D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  endedCard: { padding: 24, gap: 16 },
});
