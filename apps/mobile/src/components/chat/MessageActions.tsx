import type { ChatMessage } from '@minglo/types';
import {
  MESSAGE_REACTIONS,
  type MessageReactionEmoji,
  type ReportReason,
} from '@minglo/validation';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, Text as RNText, StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import {
  Button,
  Chip,
  GlassCard,
  ListItem,
  PressableScale,
  Text,
  TextField,
} from '@/components/ui';
import { useNoAds } from '@/lib/ads';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useTheme } from '@/theme/ThemeProvider';

/** Long-press menu: react, reply, copy, unsend (own) or report (theirs). */
export function MessageActions({
  message,
  myReaction,
  onClose,
  onReact,
  onReply,
  onUnsend,
  onReport,
}: {
  message: ChatMessage | null;
  myReaction: string | null;
  onClose: () => void;
  onReact: (emoji: MessageReactionEmoji | null) => void;
  onReply: () => void;
  onUnsend: () => void;
  onReport: () => void;
}) {
  const { t } = useTranslation();
  const { colors, spacing, radii } = useTheme();
  const m = message;
  return (
    <Modal visible={!!m} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        style={[styles.backdrop, { backgroundColor: colors.overlay }]}
        onPress={onClose}
        accessibilityLabel={t('common.cancel')}
      >
        {m ? (
          <Pressable
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surfaceElevated,
                borderRadius: radii.xl,
                padding: spacing.lg,
              },
            ]}
          >
            {!m.deleted ? (
              <View style={[styles.reactions, { marginBottom: spacing.md }]}>
                {MESSAGE_REACTIONS.map((e) => (
                  <PressableScale
                    key={e}
                    onPress={() => onReact(myReaction === e ? null : e)}
                    accessibilityLabel={t('chat.reactWith', { emoji: e })}
                    accessibilityState={{ selected: myReaction === e }}
                    style={[
                      styles.reaction,
                      myReaction === e && { backgroundColor: colors.primary + '33' },
                    ]}
                  >
                    <RNText style={styles.emoji}>{e}</RNText>
                  </PressableScale>
                ))}
              </View>
            ) : null}
            {!m.deleted ? (
              <ListItem icon="arrow-undo-outline" title={t('chat.reply')} onPress={onReply} />
            ) : null}
            {!m.deleted && m.kind === 'text' && m.body ? (
              <ListItem
                icon="copy-outline"
                title={t('chat.copy')}
                onPress={() => {
                  void Clipboard.setStringAsync(m.body ?? '');
                  onClose();
                }}
              />
            ) : null}
            {m.mine && !m.deleted ? (
              <ListItem
                icon="trash-outline"
                title={t('chat.unsend')}
                onPress={onUnsend}
                destructive
              />
            ) : null}
            {!m.mine && !m.deleted ? (
              <ListItem
                icon="flag-outline"
                title={t('chat.report')}
                onPress={onReport}
                destructive
              />
            ) : null}
          </Pressable>
        ) : null}
      </Pressable>
    </Modal>
  );
}

const REASONS: ReportReason[] = [
  'harassment',
  'spam_scam',
  'inappropriate_content',
  'hate',
  'fake_profile',
  'underage',
  'other',
];

/** Reports one message (its text is attached as evidence) and can also block. */
export function MessageReportPanel({
  message,
  callId,
  liveId,
  peerName,
  onDone,
  onBlocked,
}: {
  /** What is being reported: a message, or a call when `callId` is given. */
  message?: ChatMessage;
  callId?: string;
  /** A live stream, reported to the safety team (enough reports escalate it). */
  liveId?: string;
  peerName: string;
  onDone: () => void;
  onBlocked: () => void;
}) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [reason, setReason] = useState<ReportReason | null>(null);
  useNoAds();
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      const body = { reason, details: details.trim() || undefined, alsoBlock };
      if (liveId) await api.live.report(liveId, body);
      else if (callId) await api.calls.report(callId, body);
      else if (message) await api.messaging.report(message.id, body);
      setSent(true);
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard style={{ padding: spacing.lg, gap: spacing.md, margin: spacing.md }}>
      <Text variant="subtitle">
        {liveId
          ? t('liveRoom.reportTitle')
          : callId
            ? t('calls.reportTitle')
            : t('chat.reportTitle')}
      </Text>
      {sent ? (
        <>
          <Text variant="body" tone="secondary">
            {t('chat.reportSent')}
          </Text>
          <Button
            label={t('common.done')}
            variant="secondary"
            onPress={alsoBlock ? onBlocked : onDone}
          />
        </>
      ) : (
        <>
          <Text variant="footnote" tone="secondary">
            {t('chat.reportBody', { name: peerName })}
          </Text>
          <View style={styles.wrap}>
            {REASONS.map((r) => (
              <Chip
                key={r}
                label={t(`safety.reasons.${r}`)}
                selected={reason === r}
                onPress={() => setReason(r)}
              />
            ))}
          </View>
          <TextField
            label={t('safety.details')}
            value={details}
            onChangeText={setDetails}
            multiline
            maxLength={1000}
          />
          <Chip
            label={t('chat.alsoBlock', { name: peerName })}
            icon={alsoBlock ? 'checkbox' : 'square-outline'}
            selected={alsoBlock}
            onPress={() => setAlsoBlock(!alsoBlock)}
          />
          <FormMessage text={error} />
          <View style={[styles.row, { gap: spacing.sm }]}>
            <View style={styles.flex}>
              <Button label={t('common.cancel')} variant="ghost" onPress={onDone} />
            </View>
            <View style={styles.flex}>
              <Button
                label={t('chat.reportSend')}
                variant="danger"
                disabled={!reason}
                loading={busy}
                onPress={() => void submit()}
              />
            </View>
          </View>
        </>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', padding: 12 },
  sheet: { width: '100%' },
  reactions: { flexDirection: 'row', justifyContent: 'space-between' },
  reaction: { padding: 6, borderRadius: 20 },
  emoji: { fontSize: 28 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row' },
  flex: { flex: 1 },
});
