import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, StyleSheet, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, EmptyState, GlassCard, Screen, Skeleton, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { GROWTH_KEY, analytics, useReferral } from '@/lib/growth';
import { inviteCodeFromText } from '@/lib/growthCore';
import { useTheme } from '@/theme/ThemeProvider';

/** Invite friends: code, QR and share link, results, and entering a friend's code. */
export default function Invite() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors, spacing } = useTheme();
  const referral = useReferral();
  const r = referral.data;
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);

  if (referral.isLoading) {
    return (
      <Screen>
        <ScreenHeader title={t('invite.title')} />
        <Skeleton height={260} />
      </Screen>
    );
  }
  if (!r?.available) {
    return (
      <Screen>
        <ScreenHeader title={t('invite.title')} />
        <EmptyState icon="gift-outline" title={t('invite.title')} body={t('invite.unavailable')} />
      </Screen>
    );
  }

  const share = () => {
    if (!r.link) return;
    void Share.share({ message: t('invite.shareText', { link: r.link, code: r.code }) });
  };

  const claim = async () => {
    const code = inviteCodeFromText(entry);
    if (!code) {
      setMessage({ text: t('invite.errors.REFERRAL_INVALID'), tone: 'danger' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const next = await api.growth.claimReferral(code, 'code');
      qc.setQueryData([...GROWTH_KEY, 'referral'], next);
      analytics.track('referral.claimed');
      setEntry('');
      setMessage({ text: t('invite.claimed'), tone: 'success' });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('invite.title')} />
      <Text variant="body" tone="secondary">
        {t('invite.body', {
          inviter: r.rewards.referrerPoints,
          friend: r.rewards.referredPoints,
        })}
      </Text>
      <GlassCard style={{ alignItems: 'center', padding: spacing.xl, marginTop: spacing.lg }}>
        {r.link ? (
          <View
            style={[styles.qr, { padding: spacing.md }]}
            accessibilityLabel={t('invite.qrLabel')}
          >
            <QRCode value={r.link} size={180} backgroundColor="#FFFFFF" color="#111111" />
          </View>
        ) : null}
        <Text variant="overline" tone="muted" style={{ marginTop: spacing.lg }}>
          {t('invite.yourCode')}
        </Text>
        <Text variant="title1" selectable accessibilityLabel={r.code?.split('').join(' ')}>
          {r.code}
        </Text>
        <View style={{ marginTop: spacing.lg, alignSelf: 'stretch' }}>
          <Button label={t('invite.share')} icon="share-social-outline" onPress={share} />
        </View>
      </GlassCard>

      <View style={[styles.row, { marginTop: spacing.lg, gap: spacing.sm }]}>
        {(
          [
            ['invited', r.invited],
            ['pending', r.pending],
            ['rewarded', r.rewarded],
          ] as const
        ).map(([k, n]) => (
          <View key={k} style={[styles.stat, { borderColor: colors.border, padding: spacing.md }]}>
            <Text variant="title3">{n}</Text>
            <Text variant="caption" tone="muted">
              {t(`invite.stats.${k}`)}
            </Text>
          </View>
        ))}
      </View>
      <Text variant="caption" tone="muted" style={{ marginTop: spacing.sm }}>
        {t('invite.rules')}
      </Text>

      {r.canClaim ? (
        <View style={{ marginTop: spacing.xl, gap: spacing.sm }}>
          <TextField
            label={t('invite.enterCode')}
            value={entry}
            onChangeText={setEntry}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={80}
          />
          <Button
            label={t('invite.apply')}
            variant="outline"
            loading={busy}
            disabled={entry.trim().length < 6}
            onPress={() => void claim()}
          />
        </View>
      ) : null}
      <View style={{ marginTop: spacing.md }}>
        <FormMessage text={message?.text ?? null} tone={message?.tone ?? 'danger'} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  qr: { backgroundColor: '#FFFFFF', borderRadius: 16 },
  row: { flexDirection: 'row' },
  stat: {
    flex: 1,
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
