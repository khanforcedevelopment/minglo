import type { Post } from '@minglo/types';
import type { ReportReason } from '@minglo/validation';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { Button, Chip, GlassCard, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useTheme } from '@/theme/ThemeProvider';

const REASONS: ReportReason[] = [
  'inappropriate_content',
  'harassment',
  'spam_scam',
  'hate',
  'fake_profile',
  'underage',
  'other',
];

/** Report a post to the moderation team. */
export function PostReportPanel({ post, onDone }: { post: Post; onDone: () => void }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await api.social.report(post.id, { reason, details: details.trim() || undefined });
      setSent(true);
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard style={{ padding: spacing.lg, gap: spacing.md, marginBottom: spacing.md }}>
      <Text variant="subtitle">{t('social.reportTitle')}</Text>
      {sent ? (
        <>
          <Text variant="body" tone="secondary">
            {t('social.reportSent')}
          </Text>
          <Button label={t('common.done')} variant="secondary" onPress={onDone} />
        </>
      ) : (
        <>
          <Text variant="footnote" tone="secondary">
            {t('social.reportBody', { name: post.author.displayName })}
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
          <FormMessage text={error} />
          <View style={[styles.row, { gap: spacing.sm }]}>
            <View style={styles.flex}>
              <Button label={t('common.cancel')} variant="ghost" onPress={onDone} />
            </View>
            <View style={styles.flex}>
              <Button
                label={t('social.reportSend')}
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
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row' },
  flex: { flex: 1 },
});
