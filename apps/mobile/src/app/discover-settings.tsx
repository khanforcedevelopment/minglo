import type { DiscoverSettings } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Chip, EmptyState, GlassCard, Screen, Skeleton, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { DISCOVER_KEY, useDiscoverEnabled } from '@/lib/discover';
import { useTheme } from '@/theme/ThemeProvider';

const MODES: DiscoverSettings['mode'][] = ['both', 'dating', 'friendship'];
const MESSAGE: DiscoverSettings['messageRequests'][] = ['everyone', 'verified', 'nobody'];
const FRIEND: DiscoverSettings['friendRequests'][] = ['everyone', 'nobody'];

/** Who sees you in Discover, visit sharing, and who may send you requests. */
export default function DiscoverSettingsScreen() {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const qc = useQueryClient();
  const enabled = useDiscoverEnabled();
  const [error, setError] = useState<string | null>(null);
  const key = [...DISCOVER_KEY, 'settings'];
  const q = useQuery({ queryKey: key, queryFn: api.discover.settings, enabled });

  const update = (patch: Partial<DiscoverSettings>) => {
    const prev = q.data;
    if (prev) qc.setQueryData(key, { ...prev, ...patch });
    setError(null);
    api.discover.updateSettings(patch).then(
      (next) => {
        qc.setQueryData(key, next);
        void qc.invalidateQueries({ queryKey: DISCOVER_KEY });
      },
      (err: unknown) => {
        if (prev) qc.setQueryData(key, prev);
        setError(describeError(err, t).message);
      },
    );
  };

  if (!enabled) {
    return (
      <Screen>
        <ScreenHeader title={t('discoverSettings.title')} />
        <EmptyState
          icon="compass-outline"
          title={t('discover.comingSoonTitle')}
          body={t('discover.comingSoonBody')}
        />
      </Screen>
    );
  }

  const s = q.data;
  return (
    <Screen scroll>
      <ScreenHeader title={t('discoverSettings.title')} />
      <FormMessage text={error} />
      {!s ? (
        <Skeleton height={320} />
      ) : (
        <>
          <Card title={t('discoverSettings.showMeIn')} hint={t('discoverSettings.showMeInHint')}>
            {MODES.map((m) => (
              <Chip
                key={m}
                label={t(`discoverSettings.modes.${m}`)}
                selected={s.mode === m}
                onPress={() => update({ mode: m })}
              />
            ))}
          </Card>
          <Card title={t('discoverSettings.messageRequests')}>
            {MESSAGE.map((m) => (
              <Chip
                key={m}
                label={t(`discoverSettings.who.${m}`)}
                selected={s.messageRequests === m}
                onPress={() => update({ messageRequests: m })}
              />
            ))}
          </Card>
          <Card title={t('discoverSettings.friendRequests')}>
            {FRIEND.map((m) => (
              <Chip
                key={m}
                label={t(`discoverSettings.who.${m}`)}
                selected={s.friendRequests === m}
                onPress={() => update({ friendRequests: m })}
              />
            ))}
          </Card>
          <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.xxl }}>
            <View style={styles.row}>
              <View style={styles.flex}>
                <Text variant="bodyStrong">{t('discoverSettings.shareVisits')}</Text>
                <Text variant="caption" tone="secondary">
                  {t('discoverSettings.shareVisitsHint')}
                </Text>
              </View>
              <Switch
                value={s.shareVisits}
                onValueChange={(v) => update({ shareVisits: v })}
                trackColor={{ true: colors.primary, false: colors.border }}
                accessibilityLabel={t('discoverSettings.shareVisits')}
              />
            </View>
          </GlassCard>
        </>
      )}
    </Screen>
  );
}

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const { spacing } = useTheme();
  return (
    <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg }}>
      <Text variant="subtitle" style={{ marginBottom: spacing.sm }}>
        {title}
      </Text>
      {hint ? (
        <Text variant="caption" tone="muted" style={{ marginBottom: spacing.md }}>
          {hint}
        </Text>
      ) : null}
      <View style={styles.wrap}>{children}</View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 },
});
