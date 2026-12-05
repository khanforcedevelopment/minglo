import type { ReportReason } from '@minglo/validation';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { Button, Chip, GlassCard, Text, TextField } from '@/components/ui';
import { useNoAds } from '@/lib/ads';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useTheme } from '@/theme/ThemeProvider';

const REASONS: ReportReason[] = [
  'fake_profile',
  'inappropriate_content',
  'harassment',
  'spam_scam',
  'underage',
  'hate',
  'offline_behaviour',
  'other',
];

/** Report someone to the moderation team, optionally blocking them at the same time. */
export function ReportPanel({
  userId,
  context,
  onDone,
}: {
  userId: string;
  context: 'profile' | 'match';
  onDone: (blocked: boolean) => void;
}) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  useNoAds();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await api.safety.report({
        userId,
        reason,
        details: details.trim() || undefined,
        context,
        alsoBlock,
      });
      onDone(alsoBlock);
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard style={{ padding: spacing.lg, gap: spacing.md, marginBottom: spacing.lg }}>
      <Text variant="subtitle">{t('safety.reportTitle')}</Text>
      <Text variant="footnote" tone="secondary">
        {t('safety.reportBody')}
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
      <View style={styles.row}>
        <Text variant="body" style={styles.flex}>
          {t('safety.alsoBlock')}
        </Text>
        <Switch
          value={alsoBlock}
          onValueChange={setAlsoBlock}
          trackColor={{ true: colors.primary, false: colors.border }}
          accessibilityLabel={t('safety.alsoBlock')}
        />
      </View>
      <FormMessage text={error} />
      <Button
        label={t('safety.sendReport')}
        variant="danger"
        disabled={!reason}
        loading={busy}
        onPress={() => void submit()}
      />
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
