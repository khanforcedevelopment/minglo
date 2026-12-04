import type { MatchFilters, RelationshipGoal } from '@minglo/types';
import type { MatchFiltersInput } from '@minglo/validation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, Chip, GlassCard, ListItem, Screen, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { languageName } from '@/lib/labels';
import { useMatchQuota } from '@/lib/match';
import { useMyProfile, useProfileOptions, useSetMyProfile } from '@/lib/profile';
import { useTheme } from '@/theme/ThemeProvider';

const INTERESTED = ['women', 'men', 'everyone'] as const;
const GOALS: RelationshipGoal[] = [
  'long_term',
  'short_term',
  'friendship',
  'figuring_out',
  'networking',
];
const DISTANCES = [5, 10, 25, 50, 100, 250, 500] as const;
const toggle = <T,>(list: T[], v: T, max = 10) =>
  list.includes(v) ? list.filter((x) => x !== v) : list.length < max ? [...list, v] : list;

/** Discovery filters: basics from dating preferences plus advanced filters on paid plans. */
export default function MatchFiltersScreen() {
  const { t, i18n } = useTranslation();
  const { colors, spacing } = useTheme();
  const qc = useQueryClient();
  const me = useMyProfile();
  const options = useProfileOptions();
  const quota = useMatchQuota();
  const setProfile = useSetMyProfile();
  const saved = useQuery({ queryKey: ['match', 'filters'], queryFn: api.match.filters });

  const [prefs, setPrefs] = useState<{
    interestedIn: (typeof INTERESTED)[number];
    ageMin: string;
    ageMax: string;
    maxDistanceKm: number;
  } | null>(null);
  const [filters, setFilters] = useState<MatchFilters | null>(null);
  const [countries, setCountries] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const p =
    prefs ??
    (me.data
      ? {
          interestedIn: me.data.preferences.interestedIn,
          ageMin: String(me.data.preferences.ageMin),
          ageMax: String(me.data.preferences.ageMax),
          maxDistanceKm: me.data.preferences.maxDistanceKm,
        }
      : null);
  const f = filters ?? saved.data ?? null;
  const advanced = quota.data?.advancedFilters === true;
  const switchColors = { true: colors.primary, false: colors.border };

  if (!p || !f) {
    return (
      <Screen>
        <ScreenHeader title={t('matchFilters.title')} />
      </Screen>
    );
  }
  const setF = (patch: Partial<MatchFilters>) => setFilters({ ...f, ...patch });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const ageMin = Number.parseInt(p.ageMin, 10);
      const ageMax = Number.parseInt(p.ageMax, 10);
      if (!(ageMin >= 18 && ageMax <= 99 && ageMin <= ageMax)) {
        setError(t('profileEdit.ageRangeInvalid'));
        return;
      }
      const codes = (countries ?? f.countryCodes.join(', '))
        .split(/[\s,]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c));
      setProfile(
        await api.profiles.updatePreferences({
          interestedIn: p.interestedIn,
          ageMin,
          ageMax,
          maxDistanceKm: p.maxDistanceKm,
        }),
      );
      await api.match.updateFilters({
        ...f,
        languages: f.languages as MatchFiltersInput['languages'],
        countryCodes: codes,
        city: f.city?.trim() || null,
      });
      void qc.invalidateQueries({ queryKey: ['match'] });
      router.back();
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll keyboard>
      <ScreenHeader title={t('matchFilters.title')} />
      <FormMessage text={error} />

      <Section title={t('profileSetup.interestedIn')}>
        <View style={styles.wrap}>
          {INTERESTED.map((v) => (
            <Chip
              key={v}
              label={t(`options.${v}`)}
              selected={p.interestedIn === v}
              onPress={() => setPrefs({ ...p, interestedIn: v })}
            />
          ))}
        </View>
      </Section>

      <Section title={t('matchFilters.ageRange')}>
        <View style={[styles.row, { gap: spacing.md }]}>
          <View style={styles.flex}>
            <TextField
              label={t('profileEdit.ageMin')}
              value={p.ageMin}
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(v) => setPrefs({ ...p, ageMin: v.replace(/\D/g, '') })}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label={t('profileEdit.ageMax')}
              value={p.ageMax}
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(v) => setPrefs({ ...p, ageMax: v.replace(/\D/g, '') })}
            />
          </View>
        </View>
      </Section>

      <Section
        title={t('profileEdit.maxDistance')}
        hint={me.data?.hasLocation ? undefined : t('matchFilters.noLocation')}
      >
        <View style={styles.wrap}>
          {DISTANCES.map((d) => (
            <Chip
              key={d}
              label={`${d} km`}
              selected={p.maxDistanceKm === d}
              onPress={() => setPrefs({ ...p, maxDistanceKm: d })}
            />
          ))}
        </View>
      </Section>

      <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg }}>
        <Text variant="subtitle">{t('matchFilters.advanced')}</Text>
        {!advanced ? (
          <ListItem
            icon="lock-closed-outline"
            title={t('matchFilters.lockedTitle')}
            subtitle={t('matchFilters.lockedBody')}
            onPress={() => router.push('/subscription')}
          />
        ) : null}
        <View style={{ opacity: advanced ? 1 : 0.5 }} pointerEvents={advanced ? 'auto' : 'none'}>
          <TextField
            label={t('matchFilters.countries')}
            value={countries ?? f.countryCodes.join(', ')}
            onChangeText={setCountries}
            autoCapitalize="characters"
            placeholder="PK, AE, GB"
          />
          <TextField
            label={t('profileEdit.city')}
            value={f.city ?? ''}
            onChangeText={(v) => setF({ city: v })}
            maxLength={80}
          />
          {(
            [
              ['onlineOnly', 'matchFilters.onlineOnly'],
              ['recentlyActive', 'matchFilters.recentlyActive'],
              ['verifiedOnly', 'matchFilters.verifiedOnly'],
            ] as const
          ).map(([key, label]) => (
            <View key={key} style={[styles.row, { marginBottom: spacing.md }]}>
              <Text variant="body" style={styles.flex}>
                {t(label)}
              </Text>
              <Switch
                value={f[key]}
                onValueChange={(v) => setF({ [key]: v })}
                trackColor={switchColors}
                accessibilityLabel={t(label)}
              />
            </View>
          ))}
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileEdit.goal')}
          </Text>
          <View style={[styles.wrap, { marginBottom: spacing.lg }]}>
            {GOALS.map((g) => (
              <Chip
                key={g}
                label={t(`options.${g}`)}
                selected={f.relationshipGoals.includes(g)}
                onPress={() => setF({ relationshipGoals: toggle(f.relationshipGoals, g, 5) })}
              />
            ))}
          </View>
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileEdit.languages')}
          </Text>
          <View style={[styles.wrap, { marginBottom: spacing.lg }]}>
            {(options.data?.languages ?? []).map((code) => (
              <Chip
                key={code}
                label={languageName(code, i18n.language)}
                selected={f.languages.includes(code)}
                onPress={() => setF({ languages: toggle(f.languages, code) })}
              />
            ))}
          </View>
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileEdit.interests')}
          </Text>
          <View style={styles.wrap}>
            {(options.data?.interests ?? []).map((i) => (
              <Chip
                key={i.slug}
                label={t(`interests.${i.slug}`, { defaultValue: i.slug })}
                selected={f.interests.includes(i.slug)}
                onPress={() => setF({ interests: toggle(f.interests, i.slug) })}
              />
            ))}
          </View>
        </View>
      </GlassCard>

      <View style={{ marginBottom: spacing.xxl }}>
        <Button label={t('common.save')} loading={busy} onPress={() => void save()} />
      </View>
    </Screen>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const { spacing } = useTheme();
  return (
    <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg }}>
      <Text variant="subtitle" style={{ marginBottom: spacing.md }}>
        {title}
      </Text>
      {hint ? (
        <Text variant="caption" tone="muted" style={{ marginBottom: spacing.sm }}>
          {hint}
        </Text>
      ) : null}
      {children}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
