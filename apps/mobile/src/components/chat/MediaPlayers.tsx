import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { PressableScale, Text } from '@/components/ui';
import { formatDuration } from '@/lib/messaging';
import { useTheme } from '@/theme/ThemeProvider';

/** Voice note with play/pause and a progress bar. */
export function VoiceNote({
  url,
  durationMs,
  mine,
}: {
  url: string;
  durationMs: number | null;
  mine: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const player = useAudioPlayer(url);
  const status = useAudioPlayerStatus(player);
  const total = (status.duration || (durationMs ?? 0) / 1000) * 1000;
  const progress = total > 0 ? Math.min(1, (status.currentTime * 1000) / total) : 0;
  const tint = mine ? colors.textOnBrand : colors.primary;
  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    if (status.didJustFinish || progress >= 1) void player.seekTo(0);
    player.play();
  };
  return (
    <View style={styles.voice}>
      <PressableScale
        onPress={toggle}
        accessibilityLabel={status.playing ? t('chat.pause') : t('chat.play')}
      >
        <Ionicons name={status.playing ? 'pause-circle' : 'play-circle'} size={36} color={tint} />
      </PressableScale>
      <View style={styles.track}>
        <View style={[styles.bar, { backgroundColor: tint, opacity: 0.3 }]} />
        <View
          style={[styles.bar, styles.fill, { backgroundColor: tint, width: `${progress * 100}%` }]}
        />
      </View>
      <Text variant="caption" tone={mine ? 'onBrand' : 'secondary'}>
        {formatDuration(status.playing ? status.currentTime * 1000 : total)}
      </Text>
    </View>
  );
}

/** Short video message with native controls. */
export function VideoMessage({
  url,
  width,
  height,
}: {
  url: string;
  width: number | null;
  height: number | null;
}) {
  const { t } = useTranslation();
  const player = useVideoPlayer(url, (p) => {
    p.loop = false;
  });
  const ratio = width && height ? width / height : 9 / 16;
  return (
    <VideoView
      player={player}
      nativeControls
      contentFit="cover"
      accessibilityLabel={t('chat.kind.video')}
      style={[styles.video, { aspectRatio: Math.max(0.5, Math.min(ratio, 1.6)) }]}
    />
  );
}

const styles = StyleSheet.create({
  voice: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 200 },
  track: { flex: 1, height: 4, justifyContent: 'center' },
  bar: { position: 'absolute', left: 0, right: 0, height: 4, borderRadius: 2 },
  fill: { right: undefined },
  video: { width: 220, borderRadius: 14, overflow: 'hidden', backgroundColor: '#000' },
});
