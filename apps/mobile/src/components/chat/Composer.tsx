import { Ionicons } from '@expo/vector-icons';
import type { ChatMessage } from '@minglo/types';
import { MESSAGE_MAX_CHARS, type StickerId } from '@minglo/validation';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, TextInput, View } from 'react-native';
import { IconButton, PressableScale, Text } from '@/components/ui';
import { formatDuration, messagePreview, sendTyping } from '@/lib/messaging';
import { useTheme } from '@/theme/ThemeProvider';
import { EmojiRow, StickerPicker } from './Sticker';

export const VIDEO_MESSAGE_MAX_SECONDS = 60;
export const VOICE_MAX_MS = 120_000;
const VOICE_MIN_MS = 500;

const VOICE_PRESET = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000 };

export type OutgoingMedia =
  | { kind: 'photo'; uri: string; mime?: string | null }
  | { kind: 'video'; uri: string; mime?: string | null }
  | { kind: 'voice'; uri: string; durationMs: number };

export function Composer({
  conversationId,
  disabled,
  replyTo,
  onCancelReply,
  onSendText,
  onSendSticker,
  onSendMedia,
  onError,
}: {
  conversationId: string;
  disabled: boolean;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  onSendText: (body: string) => void;
  onSendSticker: (id: StickerId) => void;
  onSendMedia: (media: OutgoingMedia) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const { colors, radii, spacing, typography } = useTheme();
  const [draft, setDraft] = useState('');
  const [panel, setPanel] = useState<'none' | 'emoji' | 'sticker'>('none');
  const typingRef = useRef<{ on: boolean; timer: ReturnType<typeof setTimeout> | null }>({
    on: false,
    timer: null,
  });
  const recorder = useAudioRecorder(VOICE_PRESET);
  const recState = useAudioRecorderState(recorder, 250);
  const [recording, setRecording] = useState(false);

  const stopTyping = () => {
    const ref = typingRef.current;
    if (ref.timer) clearTimeout(ref.timer);
    ref.timer = null;
    if (ref.on) sendTyping(conversationId, false);
    ref.on = false;
  };
  useEffect(() => {
    const ref = typingRef.current;
    return () => {
      if (ref.timer) clearTimeout(ref.timer);
      if (ref.on) sendTyping(conversationId, false);
      ref.on = false;
      ref.timer = null;
    };
  }, [conversationId]);

  const onChange = (text: string) => {
    setDraft(text);
    const ref = typingRef.current;
    if (text.length === 0) return stopTyping();
    if (!ref.on) {
      ref.on = true;
      sendTyping(conversationId, true);
    }
    if (ref.timer) clearTimeout(ref.timer);
    ref.timer = setTimeout(stopTyping, 4_000);
  };

  const submit = () => {
    const body = draft.trim();
    if (!body) return;
    onSendText(body);
    setDraft('');
    stopTyping();
  };

  const pick = async (kind: 'photo' | 'video') => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: [kind === 'photo' ? 'images' : 'videos'],
      quality: 0.85,
      videoMaxDuration: VIDEO_MESSAGE_MAX_SECONDS,
    });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    if (kind === 'video' && asset.duration && asset.duration > VIDEO_MESSAGE_MAX_SECONDS * 1000) {
      onError(t('chat.videoTooLong', { seconds: VIDEO_MESSAGE_MAX_SECONDS }));
      return;
    }
    onSendMedia({ kind, uri: asset.uri, mime: asset.mimeType });
  };

  const startRecording = async () => {
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        onError(t('chat.micDenied'));
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      // The recorder stops itself at the limit; the user then sends or discards.
      recorder.record({ forDuration: VOICE_MAX_MS / 1000 });
      setRecording(true);
    } catch {
      onError(t('chat.recordFailed'));
    }
  };

  const finishRecording = async (send: boolean) => {
    const durationMs = recState.durationMillis;
    setRecording(false);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
    } catch {
      // Stopping can fail if the recorder never started; nothing to send then.
    }
    if (!send) return;
    if (!recorder.uri || durationMs < VOICE_MIN_MS) {
      onError(t('chat.voiceTooShort'));
      return;
    }
    onSendMedia({
      kind: 'voice',
      uri: recorder.uri,
      durationMs: Math.min(durationMs, VOICE_MAX_MS),
    });
  };

  if (disabled) {
    return (
      <View style={[styles.closed, { padding: spacing.md, borderColor: colors.border }]}>
        <Text variant="footnote" tone="muted" align="center">
          {t('chat.cannotMessage')}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
      {replyTo ? (
        <View style={[styles.row, { paddingHorizontal: spacing.md, paddingTop: spacing.sm }]}>
          <View style={[styles.replyBar, { backgroundColor: colors.primary }]} />
          <View style={styles.flex}>
            <Text variant="caption" tone="link">
              {replyTo.mine ? t('chat.replyingToSelf') : t('chat.replyingTo')}
            </Text>
            <Text variant="footnote" tone="secondary" numberOfLines={1}>
              {messagePreview(replyTo, t)}
            </Text>
          </View>
          <IconButton
            icon="close"
            accessibilityLabel={t('common.cancel')}
            onPress={onCancelReply}
          />
        </View>
      ) : null}
      {panel === 'sticker' ? (
        <View style={{ paddingHorizontal: spacing.md }}>
          <StickerPicker
            onPick={(id) => {
              onSendSticker(id);
              setPanel('none');
            }}
          />
        </View>
      ) : null}
      {panel === 'emoji' ? (
        <View style={{ paddingHorizontal: spacing.md }}>
          <EmojiRow onPick={(e) => onChange(draft + e)} />
        </View>
      ) : null}
      {recording ? (
        <View style={[styles.row, { padding: spacing.md, gap: spacing.md }]}>
          <IconButton
            icon="trash-outline"
            accessibilityLabel={t('chat.cancelRecording')}
            onPress={() => void finishRecording(false)}
          />
          <View style={[styles.dot, { backgroundColor: colors.danger }]} />
          <Text variant="bodyStrong" style={styles.flex}>
            {t('chat.recording', { time: formatDuration(recState.durationMillis) })}
          </Text>
          <IconButton
            icon="send"
            variant="filled"
            accessibilityLabel={t('chat.sendVoice')}
            onPress={() => void finishRecording(true)}
          />
        </View>
      ) : (
        <View style={[styles.row, { padding: spacing.sm, gap: spacing.xs }]}>
          <IconButton
            icon="happy-outline"
            accessibilityLabel={t('chat.emoji')}
            onPress={() => setPanel(panel === 'emoji' ? 'none' : 'emoji')}
          />
          <IconButton
            icon="images-outline"
            accessibilityLabel={t('chat.sendPhoto')}
            onPress={() => void pick('photo')}
          />
          <IconButton
            icon="videocam-outline"
            accessibilityLabel={t('chat.sendVideo')}
            onPress={() => void pick('video')}
          />
          <View
            style={[
              styles.inputWrap,
              {
                backgroundColor: colors.inputBackground,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <TextInput
              value={draft}
              onChangeText={onChange}
              placeholder={t('chat.placeholder')}
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={MESSAGE_MAX_CHARS}
              accessibilityLabel={t('chat.placeholder')}
              style={[
                styles.input,
                { color: colors.textPrimary, fontFamily: typography.fontFamily.body },
              ]}
            />
            <PressableScale
              onPress={() => setPanel(panel === 'sticker' ? 'none' : 'sticker')}
              accessibilityLabel={t('chat.stickers.title')}
            >
              <Ionicons name="color-palette-outline" size={22} color={colors.textSecondary} />
            </PressableScale>
          </View>
          {draft.trim().length > 0 ? (
            <IconButton
              icon="send"
              variant="filled"
              accessibilityLabel={t('chat.send')}
              onPress={submit}
            />
          ) : (
            <IconButton
              icon="mic-outline"
              variant="filled"
              accessibilityLabel={t('chat.recordVoice')}
              onPress={() => void startRecording()}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  closed: { borderTopWidth: StyleSheet.hairlineWidth },
  replyBar: { width: 3, alignSelf: 'stretch', borderRadius: 2, marginEnd: 8 },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  input: { flex: 1, maxHeight: 120, fontSize: 15, paddingVertical: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
