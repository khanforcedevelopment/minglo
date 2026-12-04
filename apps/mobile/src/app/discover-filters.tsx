import type { DiscoverSort } from '@minglo/types';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, Chip, GlassCard, Screen, Text, TextField } from '@/components/ui';
import { type DiscoverFilters, EMPTY_DISCOVER_FILTERS, useDiscoverStore } from '@/stores/discover';
import { useTheme } from '@/theme/ThemeProvider';

const SORTS: DiscoverSort[] = ['recommended', 'distance', 'active', 'newest'];
const DISTANCES = [5, 10, 25, 50, 100, 250, 500] as const;

const parseAge = (v: string) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n >= 18 && n <= 99 ? n : undefined;
};

/** Discover filters: sorting, place, distance, age, online and verified. */
export default function DiscoverFiltersScreen() {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const saved = useDiscoverStore((s) => s.filters);
  const setFilters = useDiscoverStore((s) => s.setFilters);
  const [f, setF] = useState<DiscoverFilters>(saved);
  const [countries, setCountries] = useState(saved.countryCodes.join(', '));
  const [ageMin, setAgeMin] = useState(saved.ageMin ? String(saved.ageMin) : '');
  const [ageMax, setAgeMax] = useState(saved.ageMax ? String(saved.ageMax) : '');
  const switchColors = { true: colors.primary, false: colors.border };

  const apply = () => {
    const min = parseAge(ageMin);
    const max = parseAge(ageMax);
    setFilters({
      ...f,
      countryCodes: countries
        .split(/[\s,]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c))
        .slice(0, 20),
      city: f.city.trim(),
      ageMin: min !== undefined && max !== undefined && min > max ? max : min,
      ageMax: min !== undefined && max !== undefined && min > max ? min : max,
    });
    router.back();
  };

  return (
    <Screen scroll keyboard>
      <ScreenHeader title={t('discoverFilters.title')} close />

      <Section title={t('discoverFilters.sort')}>
        <View style={styles.wrap}>
          <Chip
            label={t('discoverFilters.sortDefault')}
            selected={!f.sort}
            onPress={() => setF({ ...f, sort: undefined })}
          />
          {SORTS.map((s) => (
            <Chip
              key={s}
              label={t(`discoverFilters.sorts.${s}`)}
              selected={f.sort === s}
              onPress={() => setF({ ...f, sort: s })}
            />
          ))}
        </View>
      </Section>

      <Section title={t('discoverFilters.place')}>
        <TextField
          label={t('matchFilters.countries')}
          value={countries}
          onChangeText={setCountries}
          autoCapitalize="characters"
          placeholder="PK, AE, GB"
        />
        <TextField
          label={t('profileEdit.city')}
          value={f.city}
          onChangeText={(v) => setF({ ...f, city: v })}
          maxLength={80}
        />
      </Section>

      <Section title={t('profileEdit.maxDistance')} hint={t('discoverFilters.distanceHint')}>
        <View style={styles.wrap}>
          <Chip
            label={t('discoverFilters.anyDistance')}
            selected={f.distanceKm === undefined}
            onPress={() => setF({ ...f, distanceKm: undefined })}
          />
          {DISTANCES.map((d) => (
            <Chip
              key={d}
              label={`${d} km`}
              selected={f.distanceKm === d}
              onPress={() => setF({ ...f, distanceKm: d })}
            />
          ))}
        </View>
      </Section>

      <Section title={t('matchFilters.ageRange')}>
        <View style={[styles.row, { gap: spacing.md }]}>
          <View style={styles.flex}>
            <TextField
              label={t('profileEdit.ageMin')}
              value={ageMin}
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(v) => setAgeMin(v.replace(/\D/g, ''))}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label={t('profileEdit.ageMax')}
              value={ageMax}
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(v) => setAgeMax(v.replace(/\D/g, ''))}
            />
          </View>
        </View>
      </Section>

      <Section title={t('discoverFilters.more')}>
        {(
          [
            ['onlineOnly', 'matchFilters.onlineOnly'],
            ['verifiedOnly', 'matchFilters.verifiedOnly'],
          ] as const
        ).map(([key, label]) => (
          <View key={key} style={[styles.row, { marginBottom: spacing.md }]}>
            <Text variant="body" style={styles.flex}>
              {t(label)}
            </Text>
            <Switch
              value={f[key]}
              onValueChange={(v) => setF({ ...f, [key]: v })}
              trackColor={switchColors}
              accessibilityLabel={t(label)}
            />
          </View>
        ))}
      </Section>

      <View style={[styles.row, { gap: spacing.md, marginBottom: spacing.xxl }]}>
        <View style={styles.flex}>
          <Button
            label={t('discoverFilters.reset')}
            variant="outline"
            onPress={() => {
              setF(EMPTY_DISCOVER_FILTERS);
              setCountries('');
              setAgeMin('');
              setAgeMax('');
            }}
          />
        </View>
        <View style={styles.flex}>
          <Button label={t('discoverFilters.apply')} onPress={apply} />
        </View>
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
