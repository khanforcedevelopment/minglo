import { Ionicons } from '@expo/vector-icons';
import type { ChatMessage } from '@minglo/types';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/ui';
import { messagePreview } from '@/lib/messaging';
import { useTheme } from '@/theme/ThemeProvider';
import { VideoMessage, VoiceNote } from './MediaPlayers';
import { Sticker, isStickerId } from './Sticker';

export type Tick = 'sending' | 'failed' | 'sent' | 'delivered' | 'read' | null;

function TickIcon({ tick }: { tick: Tick }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  if (!tick) return null;
  const map = {
    sending: { icon: 'time-outline', color: colors.textMuted },
    failed: { icon: 'alert-circle', color: colors.danger },
    sent: { icon: 'checkmark', color: colors.textMuted },
    delivered: { icon: 'checkmark-done', color: colors.textMuted },
    read: { icon: 'checkmark-done', color: colors.primary },
  } as const;
  const v = map[tick];
  return (
    <Ionicons
      name={v.icon}
      size={14}
      color={v.color}
      accessibilityLabel={t(`chat.status.${tick}`)}
    />
  );
}

function MediaPending({ mine }: { mine: boolean }) {
  const { t } = useTranslation();
  return (
    <View style={styles.pending}>
      <Ionicons name="hourglass-outline" size={18} color={mine ? '#fff' : '#888'} />
      <Text variant="footnote" tone={mine ? 'onBrand' : 'secondary'}>
        {t('chat.mediaPending')}
      </Text>
    </View>
  );
}

export function MessageBubble({
  message,
  tick,
  onLongPress,
  onRetry,
}: {
  message: ChatMessage;
  tick: Tick;
  onLongPress?: () => void;
  onRetry?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
  const mine = message.mine;
  const time = new Date(message.createdAt).toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });

  const reactions = message.reactions.length > 0 && (
    <View
      style={[
        styles.reactions,
        { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
        mine ? styles.alignEnd : styles.alignStart,
      ]}
    >
      <Text variant="caption">{message.reactions.map((r) => r.emoji).join('')}</Text>
    </View>
  );

  const reply = message.replyTo && (
    <View
      style={[
        styles.reply,
        { borderColor: mine ? 'rgba(255,255,255,0.7)' : colors.primary, marginBottom: 4 },
      ]}
    >
      <Text variant="caption" tone={mine ? 'onBrand' : 'secondary'} numberOfLines={2}>
        {messagePreview(message.replyTo, t)}
      </Text>
    </View>
  );

  let content: ReactNode;
  let bare = false;
  if (message.deleted) {
    content = (
      <Text variant="footnote" tone={mine ? 'onBrand' : 'muted'} style={styles.italic}>
        {t('chat.deleted')}
      </Text>
    );
  } else if (message.kind === 'sticker' && isStickerId(message.sticker)) {
    bare = true;
    content = <Sticker id={message.sticker} />;
  } else if (message.kind === 'photo' || message.kind === 'video' || message.kind === 'voice') {
    const media = message.media;
    if (!media?.url) content = <MediaPending mine={mine} />;
    else if (message.kind === 'photo') {
      bare = true;
      const ratio = media.width && media.height ? media.width / media.height : 1;
      content = (
        <Image
          source={{ uri: media.url }}
          accessibilityLabel={t('chat.kind.photo')}
          contentFit="cover"
          style={[styles.photo, { aspectRatio: Math.max(0.6, Math.min(ratio, 1.6)) }]}
        />
      );
    } else if (message.kind === 'video') {
      bare = true;
      content = <VideoMessage url={media.url} width={media.width} height={media.height} />;
    } else {
      content = <VoiceNote url={media.url} durationMs={media.durationMs} mine={mine} />;
    }
  } else {
    content = (
      <Text variant="body" tone={mine ? 'onBrand' : 'primary'} selectable>
        {message.body}
      </Text>
    );
  }

  const inner = (
    <>
      {reply}
      {content}
    </>
  );
  const bubbleShape = {
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomRightRadius: mine ? 6 : radii.lg,
    borderBottomLeftRadius: mine ? radii.lg : 6,
  };

  return (
    <View style={[styles.wrap, mine ? styles.alignEnd : styles.alignStart]}>
      <Pressable
        onLongPress={onLongPress}
        onPress={tick === 'failed' ? onRetry : undefined}
        delayLongPress={300}
        accessibilityHint={t('chat.longPressHint')}
        style={styles.max}
      >
        {bare ? (
          <View>
            {message.replyTo ? (
              <View
                style={[bubbleShape, { backgroundColor: colors.surfaceElevated, marginBottom: 4 }]}
              >
                <Text variant="caption" tone="secondary" numberOfLines={2}>
                  {messagePreview(message.replyTo, t)}
                </Text>
              </View>
            ) : null}
            {content}
          </View>
        ) : mine ? (
          <LinearGradient
            colors={gradients.brand}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={bubbleShape}
          >
            {inner}
          </LinearGradient>
        ) : (
          <View style={[bubbleShape, { backgroundColor: colors.surfaceElevated }]}>{inner}</View>
        )}
      </Pressable>
      {reactions}
      <View style={[styles.meta, mine ? styles.alignEnd : styles.alignStart]}>
        <Text variant="caption" tone="muted">
          {tick === 'failed' ? t('chat.tapToRetry') : time}
        </Text>
        {mine ? <TickIcon tick={tick} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginVertical: 3, maxWidth: '100%' },
  max: { maxWidth: 290 },
  alignEnd: { alignSelf: 'flex-end' },
  alignStart: { alignSelf: 'flex-start' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  reply: { borderStartWidth: 3, paddingStart: 8 },
  reactions: {
    marginTop: -6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  photo: { width: 220, borderRadius: 14 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  italic: { fontStyle: 'italic' },
});
