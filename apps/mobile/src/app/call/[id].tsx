import { Ionicons } from '@expo/vector-icons';
import type { Call, CallJoin } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { RtcSurfaceView } from 'react-native-agora';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, PressableScale, Text } from '@/components/ui';
import { useNoAds } from '@/lib/ads';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { CALLS_KEY, OPEN, formatCallDuration, qualityBars, useCallStore } from '@/lib/calls';
import { conversationKey } from '@/lib/messaging';
import { type LinkState, callEngine } from '@/lib/rtc';
import { useTheme } from '@/theme/ThemeProvider';

function RoundButton({
  icon,
  label,
  onPress,
  active,
  danger,
  big,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  active?: boolean;
  danger?: boolean;
  big?: boolean;
}) {
  const { colors } = useTheme();
  const size = big ? 72 : 56;
  return (
    <View style={styles.buttonWrap}>
      <PressableScale
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: !!active }}
        style={[
          styles.round,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: danger ? colors.danger : active ? '#FFFFFF' : 'rgba(255,255,255,0.18)',
          },
        ]}
      >
        <Ionicons name={icon} size={big ? 32 : 26} color={active && !danger ? '#111' : '#fff'} />
      </PressableScale>
      <Text variant="caption" tone="onBrand" style={styles.buttonLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function SignalBars({ quality }: { quality: number }) {
  const { t } = useTranslation();
  const bars = qualityBars(quality);
  return (
    <View
      style={styles.bars}
      accessibilityLabel={t('call.signal', { bars })}
      accessibilityRole="image"
    >
      {[1, 2, 3, 4].map((b) => (
        <View
          key={b}
          style={[
            styles.bar,
            { height: 4 + b * 3, opacity: b <= bars ? 1 : 0.3 },
            bars <= 1 && b <= bars ? { backgroundColor: '#FCA5A5' } : null,
          ]}
        />
      ))}
    </View>
  );
}

async function permissionsFor(video: boolean): Promise<boolean> {
  const mic = await requestRecordingPermissionsAsync();
  if (!mic.granted) return false;
  if (!video) return true;
  const cam = await ImagePicker.requestCameraPermissionsAsync();
  return cam.granted;
}

/** Ringing, incoming and in-call screen. Calls are never recorded. */
export default function CallScreen() {
  useNoAds();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { gradients } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const callId = String(id);
  const join = useCallStore((s) => (s.join?.call.id === callId ? s.join : null));
  const live = useCallStore((s) => s.calls[callId]);
  const fetched = useQuery({
    queryKey: [...CALLS_KEY, 'call', callId],
    queryFn: () => api.calls.get(callId),
    enabled: !live,
  });
  const call: Call | undefined = live ?? fetched.data;
  const conversation = useQuery({
    queryKey: conversationKey(call?.conversationId ?? ''),
    queryFn: () => api.messaging.get(call!.conversationId),
    enabled: !!call,
  });
  const peerName = conversation.data?.peer.displayName ?? t('call.someone');

  const [link, setLink] = useState<LinkState>('idle');
  const [peerHere, setPeerHere] = useState(false);
  const [peerVideo, setPeerVideo] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [speaker, setSpeaker] = useState(false);
  const [quality, setQuality] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const worst = useRef(0);
  const joined = useRef(false);
  const [inChannel, setInChannel] = useState(false);

  const video = call?.kind === 'video';
  const open = call ? OPEN.includes(call.status) : true;

  const leave = (delayMs = 1200) => {
    if (joined.current) callEngine.leave();
    joined.current = false;
    useCallStore.getState().setJoin(null);
    void qc.invalidateQueries({ queryKey: [...CALLS_KEY, 'list'] });
    setTimeout(
      () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/messages')),
      delayMs,
    );
  };

  const hangUp = async (reason: 'hangup' | 'network' | 'error' | 'permission' = 'hangup') => {
    setBusy(true);
    try {
      const ended = await api.calls.end(callId, {
        reason,
        ...(worst.current > 0 ? { worstQuality: worst.current } : {}),
      });
      useCallStore.getState().upsert(ended);
    } catch {
      // The server also closes unanswered and abandoned calls on its own.
    }
    leave(400);
  };

  const connect = async (j: CallJoin) => {
    if (joined.current) return;
    if (!(await permissionsFor(j.call.kind === 'video'))) {
      setError(t('call.permissionNeeded'));
      await hangUp('permission');
      return;
    }
    joined.current = true;
    setInChannel(true);
    setSpeaker(j.call.kind === 'video');
    callEngine.join(j, j.call.kind === 'video', {
      onLinkState: setLink,
      onPeerJoined: () => setPeerHere(true),
      onPeerLeft: (dropped) => {
        setPeerHere(false);
        // A peer who hung up is reported by the server; a dropped peer may come back.
        if (!dropped) void hangUp();
      },
      onPeerVideo: setPeerVideo,
      onQuality: (q) => {
        setQuality(q);
        if (q > worst.current && q <= 6) worst.current = q;
      },
      onTokenWillExpire: () => {
        void api.calls
          .token(callId)
          .then((fresh) => callEngine.renewToken(fresh.rtc.token))
          .catch(() => undefined);
      },
    });
  };

  // The caller joins the channel straight away (it rings while they wait).
  useEffect(() => {
    if (join && join.call.direction === 'outgoing' && !joined.current) void connect(join);
  }, [join]); // eslint-disable-line react-hooks/exhaustive-deps

  // The other side ended, declined, or the call timed out.
  useEffect(() => {
    if (call && !OPEN.includes(call.status)) leave();
  }, [call?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never leave a channel open when the screen goes away.
  useEffect(
    () => () => {
      if (joined.current) callEngine.leave();
    },
    [],
  );

  useEffect(() => {
    if (call?.status !== 'accepted') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [call?.status]);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const j = await api.calls.accept(callId);
      useCallStore.getState().setJoin(j);
      await connect(j);
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  const incomingRinging = call?.status === 'ringing' && call.direction === 'incoming';
  const status = !call
    ? t('call.connecting')
    : call.status === 'ringing'
      ? call.direction === 'outgoing'
        ? t('call.ringing')
        : video
          ? t('call.incomingVideo')
          : t('call.incomingAudio')
      : call.status === 'accepted'
        ? link === 'reconnecting'
          ? t('call.reconnecting')
          : !peerHere
            ? t('call.connecting')
            : formatCallDuration((now - new Date(call.answeredAt ?? now).getTime()) / 1000)
        : t(`call.ended.${call.status}`);

  return (
    <View style={styles.flex}>
      <LinearGradient colors={gradients.night} style={StyleSheet.absoluteFill} />
      {video && call?.status === 'accepted' && inChannel && peerVideo && join ? (
        <RtcSurfaceView canvas={{ uid: join.rtc.peerUid }} style={StyleSheet.absoluteFill} />
      ) : null}
      <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
        <View style={styles.top}>
          {call?.status === 'accepted' ? <SignalBars quality={quality} /> : <View />}
          <Text variant="caption" tone="onBrand" style={styles.private}>
            <Ionicons name="lock-closed" size={11} color="#fff" /> {t('call.notRecorded')}
          </Text>
        </View>

        {!(video && peerVideo && call?.status === 'accepted') ? (
          <View style={styles.center}>
            <Avatar name={peerName} size={120} ring />
            <Text variant="title1" tone="onBrand" style={styles.name}>
              {peerName}
            </Text>
            <Text
              variant="body"
              tone="onBrand"
              style={styles.status}
              accessibilityLiveRegion="polite"
            >
              {status}
            </Text>
          </View>
        ) : (
          <View style={styles.overlayName}>
            <Text variant="subtitle" tone="onBrand">
              {peerName}
            </Text>
            <Text variant="caption" tone="onBrand">
              {status}
            </Text>
          </View>
        )}

        {video && cameraOn && inChannel && open ? (
          <View style={styles.preview}>
            <RtcSurfaceView
              canvas={{ uid: 0 }}
              style={StyleSheet.absoluteFill}
              zOrderMediaOverlay
            />
          </View>
        ) : null}

        {error ? (
          <Text variant="footnote" tone="onBrand" align="center" style={styles.error}>
            {error}
          </Text>
        ) : null}

        {incomingRinging ? (
          <View style={styles.controls}>
            <RoundButton
              icon="close"
              label={t('call.decline')}
              danger
              big
              onPress={() => void hangUp()}
            />
            <RoundButton
              icon={video ? 'videocam' : 'call'}
              label={t('call.accept')}
              big
              active
              onPress={() => (busy ? undefined : void accept())}
            />
          </View>
        ) : open ? (
          <View style={styles.controls}>
            <RoundButton
              icon={muted ? 'mic-off' : 'mic'}
              label={muted ? t('call.unmute') : t('call.mute')}
              active={muted}
              onPress={() => {
                callEngine.setMuted(!muted);
                setMuted(!muted);
              }}
            />
            {video ? (
              <RoundButton
                icon={cameraOn ? 'videocam' : 'videocam-off'}
                label={cameraOn ? t('call.cameraOff') : t('call.cameraOn')}
                active={!cameraOn}
                onPress={() => {
                  callEngine.setCameraOn(!cameraOn);
                  setCameraOn(!cameraOn);
                }}
              />
            ) : null}
            {video ? (
              <RoundButton
                icon="camera-reverse"
                label={t('call.flip')}
                onPress={() => callEngine.switchCamera()}
              />
            ) : null}
            <RoundButton
              icon={speaker ? 'volume-high' : 'volume-low'}
              label={t('call.speaker')}
              active={speaker}
              onPress={() => {
                callEngine.setSpeaker(!speaker);
                setSpeaker(!speaker);
              }}
            />
            <RoundButton
              icon="call"
              label={t('call.end')}
              danger
              onPress={() => (busy ? undefined : void hangUp())}
            />
          </View>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  private: { opacity: 0.8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  name: { marginTop: 16 },
  status: { opacity: 0.85 },
  overlayName: { flex: 1, paddingHorizontal: 20, paddingTop: 12 },
  preview: {
    position: 'absolute',
    right: 16,
    top: 72,
    width: 110,
    height: 160,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  error: { marginHorizontal: 24, marginBottom: 12 },
  controls: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingBottom: 24,
  },
  buttonWrap: { alignItems: 'center', width: 76 },
  round: { alignItems: 'center', justifyContent: 'center' },
  buttonLabel: { marginTop: 6, opacity: 0.9 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 18 },
  bar: { width: 4, borderRadius: 1, backgroundColor: '#fff' },
});
