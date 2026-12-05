import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Switch, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Avatar, Button, GlassCard, Screen, Skeleton, Text } from '@/components/ui';
import { ADS_KEY, playRewarded, startAds, useAdsConfig } from '@/lib/ads';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { SOCIAL_KEY, useFlag } from '@/lib/social';
import { QUOTA_KEY } from '@/lib/match';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Optional, flag-controlled extras: daily check-in, achievement badges and
 * opt-in popularity rankings. Points are collectible only and have no cash value.
 */
export default function Rewards() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors, spacing, radii } = useTheme();
  const checkInOn = useFlag('rewards.dailyCheckIn');
  const achievementsOn = useFlag('social.achievements');
  const rankingsOn = useFlag('social.rankings');
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);
  const welcomeOn = useFlag('growth.welcomeReward');
  const userId = useSession((st) => st.user?.id ?? null);
  const rewarded = useAdsConfig().data?.rewarded;

  const claimWelcome = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.growth.welcome();
      setMessage({
        text: res.alreadyClaimed
          ? t('growth.welcomeAlready')
          : t('growth.welcomeClaimed', { count: res.points }),
        tone: 'success',
      });
      void qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'rewards'] });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  // The reward is paid by the server after AdMob's signed callback, not by the app.
  const watch = async () => {
    if (!userId) return;
    setWatching(true);
    setMessage(null);
    try {
      await startAds();
      const watched = await playRewarded(userId);
      setMessage(
        watched
          ? { text: t('ads.rewardPending'), tone: 'success' }
          : { text: t('ads.notAvailable'), tone: 'danger' },
      );
      setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ADS_KEY });
        void qc.invalidateQueries({ queryKey: QUOTA_KEY });
      }, 4000);
    } finally {
      setWatching(false);
    }
  };
  const [message, setMessage] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null);
  const summary = useQuery({ queryKey: [...SOCIAL_KEY, 'rewards'], queryFn: api.social.rewards });
  const rankings = useQuery({
    queryKey: [...SOCIAL_KEY, 'rankings'],
    queryFn: api.social.rankings,
    enabled: rankingsOn,
  });

  const checkIn = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.social.checkIn();
      setMessage({
        text: t('rewards.checkedIn', { points: res.pointsAwarded, streak: res.streak }),
        tone: 'success',
      });
      await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'rewards'] });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const setRankings = async (value: boolean) => {
    try {
      await api.social.rewardSettings(value);
      await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'rewards'] });
      void qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'rankings'] });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, tone: 'danger' });
    }
  };

  const s = summary.data;
  return (
    <Screen>
      <ScreenHeader title={t('rewards.title')} />
      <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xxxl }}>
        {summary.isLoading || !s ? (
          <Skeleton height={140} radius={radii.lg} />
        ) : (
          <GlassCard style={{ padding: spacing.lg, gap: spacing.sm }}>
            <Text variant="title2">{t('rewards.points', { count: s.points })}</Text>
            <Text variant="footnote" tone="secondary">
              {t('rewards.noCashValue')}
            </Text>
            {checkInOn ? (
              <>
                <Text variant="body">{t('rewards.streak', { count: s.streak })}</Text>
                <Button
                  label={t(s.checkedInToday ? 'rewards.checkedInToday' : 'rewards.checkIn')}
                  icon="calendar-outline"
                  disabled={s.checkedInToday}
                  loading={busy}
                  onPress={() => void checkIn()}
                />
              </>
            ) : null}
            {welcomeOn ? (
              <Button
                label={t('growth.welcomeClaim')}
                icon="gift-outline"
                variant="outline"
                loading={busy}
                onPress={() => void claimWelcome()}
              />
            ) : null}
            {rewarded?.available ? (
              <Button
                label={t('ads.watchForSuperLike', { count: rewarded.remainingToday })}
                icon="play-circle-outline"
                variant="outline"
                disabled={rewarded.remainingToday <= 0 || watching}
                loading={watching}
                onPress={() => void watch()}
              />
            ) : null}
            <FormMessage text={message?.text ?? null} tone={message?.tone} />
          </GlassCard>
        )}

        {achievementsOn && s ? (
          <GlassCard style={{ padding: spacing.lg, gap: spacing.sm }}>
            <Text variant="subtitle">{t('rewards.achievements')}</Text>
            {s.achievements.map((a) => (
              <View key={a.slug} style={[styles.row, { gap: spacing.md }]}>
                <Ionicons
                  name={a.awardedAt ? 'ribbon' : 'ribbon-outline'}
                  size={22}
                  color={a.awardedAt ? colors.gold : colors.textMuted}
                />
                <View style={styles.flex}>
                  <Text variant="bodyStrong" tone={a.awardedAt ? 'primary' : 'secondary'}>
                    {t(`rewards.badges.${a.slug}`, { defaultValue: a.slug })}
                  </Text>
                  <Text variant="caption" tone="secondary">
                    {t('rewards.points', { count: a.points })}
                  </Text>
                </View>
              </View>
            ))}
          </GlassCard>
        ) : null}

        {rankingsOn && s ? (
          <GlassCard style={{ padding: spacing.lg, gap: spacing.sm }}>
            <Text variant="subtitle">{t('rewards.rankings')}</Text>
            <View style={[styles.row, { gap: spacing.md }]}>
              <View style={styles.flex}>
                <Text variant="body">{t('rewards.showMe')}</Text>
                <Text variant="caption" tone="secondary">
                  {t('rewards.showMeHint')}
                </Text>
              </View>
              <Switch
                value={s.showInRankings}
                onValueChange={(v) => void setRankings(v)}
                accessibilityLabel={t('rewards.showMe')}
              />
            </View>
            {(rankings.data ?? []).map((r) => (
              <View key={r.author.userId} style={[styles.row, { gap: spacing.md }]}>
                <Text variant="bodyStrong" style={{ width: 28 }}>
                  {r.rank}
                </Text>
                <Avatar name={r.author.displayName} size={32} />
                <Text variant="body" style={styles.flex} numberOfLines={1}>
                  {r.author.displayName}
                </Text>
                <Text variant="caption" tone="secondary">
                  {r.score}
                </Text>
              </View>
            ))}
            {rankings.data && rankings.data.length === 0 ? (
              <Text variant="footnote" tone="secondary">
                {t('rewards.noRankings')}
              </Text>
            ) : null}
          </GlassCard>
        ) : null}

        <GlassCard style={{ padding: spacing.lg, gap: spacing.xs, opacity: 0.6 }}>
          <Text variant="subtitle">{t('rewards.miniGames')}</Text>
          <Text variant="footnote" tone="secondary">
            {t('rewards.miniGamesSoon')}
          </Text>
        </GlassCard>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
