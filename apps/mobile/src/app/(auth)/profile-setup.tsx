import { profileSetupSchema } from '@minglo/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInRight, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { AuthHeader } from '@/components/AuthHeader';
import { FormMessage } from '@/components/FormMessage';
import { Button, Chip, Screen, Text, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { i18nLocale } from '@/i18n';
import { api } from '@/lib/api';
import { describeError, handleAuthResult } from '@/lib/auth';
import { getDeviceInfo } from '@/lib/device';
import { useAuthFlow } from '@/stores/authFlow';
import { useTheme } from '@/theme/ThemeProvider';

const GENDERS = ['woman', 'man', 'non_binary', 'other', 'prefer_not_to_say'] as const;
const INTERESTED = ['women', 'men', 'everyone'] as const;
const GOALS = ['long_term', 'short_term', 'friendship', 'figuring_out', 'networking'] as const;
const INTERESTS = [
  'travel',
  'coffee',
  'music',
  'fitness',
  'photography',
  'cooking',
  'gaming',
  'reading',
  'cricket',
  'football',
  'art',
  'movies',
  'hiking',
  'pets',
  'fashion',
  'technology',
];

/** Discovery age ranges offered at sign-up; refined later in discovery settings. */
const AGE_RANGES = [
  [18, 25],
  [22, 30],
  [25, 35],
  [30, 45],
  [40, 60],
  [18, 99],
] as const;
const DISTANCES = [10, 25, 50, 100, 250, 500] as const;

const STEP_FIELDS = [
  ['displayName', 'dateOfBirth', 'gender'],
  ['interestedIn', 'relationshipGoal', 'country'],
  ['interests'],
] as const;

export default function ProfileSetup() {
  const { t } = useTranslation();
  const { colors, spacing, radii } = useTheme();
  const [step, setStep] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [ageRange, setAgeRange] = useState(2);
  const [distance, setDistance] = useState<number>(50);
  const draft = useAuthFlow((s) => s.draft);
  const form = useFormState(profileSetupSchema, {
    displayName: '',
    dateOfBirth: '',
    gender: 'woman',
    interestedIn: 'everyone',
    country: '',
    relationshipGoal: 'long_term',
    interests: [],
    bio: undefined,
  });

  const progress = useAnimatedStyle(() => ({ width: withTiming(`${((step + 1) / 3) * 100}%`) }));

  const next = () => {
    const result = profileSetupSchema.safeParse(form.values);
    const fields = STEP_FIELDS[step] as readonly string[];
    const stepErrors = result.success
      ? []
      : result.error.issues.filter((i) => fields.includes(String(i.path[0])));
    if (stepErrors.length > 0) {
      form.validate();
      return;
    }
    if (step < 2) {
      setStep(step + 1);
      return;
    }
    if (!form.validate()) return;
    if (!draft) {
      router.replace('/(auth)/welcome');
      return;
    }
    void submit();
  };

  /** Creates the account with everything collected so far, then verifies the contact. */
  const submit = async () => {
    setNotice(null);
    setSubmitting(true);
    const [ageMin, ageMax] = AGE_RANGES[ageRange]!;
    const v = form.values;
    const profile = {
      displayName: v.displayName.trim(),
      dateOfBirth: v.dateOfBirth.trim(),
      gender: v.gender,
      countryCode: v.country,
      relationshipGoal: v.relationshipGoal,
      interests: v.interests,
      bio: v.bio,
      preferences: { interestedIn: v.interestedIn, ageMin, ageMax, maxDistanceKm: distance },
      acceptTerms: true as const,
      locale: i18nLocale(),
    };
    try {
      const device = await getDeviceInfo();
      const result =
        draft!.method === 'email'
          ? await api.auth.registerEmail({
              ...profile,
              email: draft!.email!,
              password: draft!.password!,
              device,
            })
          : draft!.method === 'phone'
            ? await api.auth.registerPhone({ ...profile, phone: draft!.phone!, device })
            : await api.auth.completeSocial({
                ...profile,
                socialToken: draft!.socialToken!,
                device,
              });
      await handleAuthResult(result);
    } catch (err) {
      const { message, fields } = describeError(err, t);
      const fieldMessage = Object.values(fields)[0];
      setNotice(fieldMessage ?? message);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleInterest = (slug: string) => {
    const current = form.values.interests;
    form.setField(
      'interests',
      current.includes(slug)
        ? current.filter((s) => s !== slug)
        : current.length >= 10
          ? current
          : [...current, slug],
    );
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader
        title={t('profileSetup.title')}
        step={t('profileSetup.stepOf', { current: step + 1, total: 3 })}
      />
      <View
        style={[
          styles.track,
          {
            backgroundColor: colors.surfaceElevated,
            borderRadius: radii.pill,
            marginBottom: spacing.xxl,
          },
        ]}
      >
        <Animated.View
          style={[
            styles.bar,
            { backgroundColor: colors.accent, borderRadius: radii.pill },
            progress,
          ]}
        />
      </View>

      {step === 0 ? (
        <Animated.View entering={FadeInRight} key="s0">
          <TextField
            label={t('profileSetup.name')}
            value={form.values.displayName}
            onChangeText={(v) => form.setField('displayName', v)}
            error={form.errors.displayName}
            autoComplete="given-name"
            testID="setup-name"
          />
          <TextField
            label={t('profileSetup.dateOfBirth')}
            value={form.values.dateOfBirth}
            onChangeText={(v) => form.setField('dateOfBirth', v)}
            error={form.errors.dateOfBirth}
            placeholder="1998-05-21"
            keyboardType="numbers-and-punctuation"
            testID="setup-dob"
          />
          <Text variant="caption" tone="muted" style={{ marginBottom: spacing.lg }}>
            {t('profileSetup.ageNotice')}
          </Text>
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileSetup.gender')}
          </Text>
          <View style={styles.wrap}>
            {GENDERS.map((g) => (
              <Chip
                key={g}
                label={t(`options.${g}`)}
                selected={form.values.gender === g}
                onPress={() => form.setField('gender', g)}
              />
            ))}
          </View>
        </Animated.View>
      ) : null}

      {step === 1 ? (
        <Animated.View entering={FadeInRight} key="s1">
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileSetup.interestedIn')}
          </Text>
          <View style={[styles.wrap, { marginBottom: spacing.xl }]}>
            {INTERESTED.map((g) => (
              <Chip
                key={g}
                label={t(`options.${g}`)}
                selected={form.values.interestedIn === g}
                onPress={() => form.setField('interestedIn', g)}
              />
            ))}
          </View>
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileSetup.goal')}
          </Text>
          <View style={[styles.wrap, { marginBottom: spacing.xl }]}>
            {GOALS.map((g) => (
              <Chip
                key={g}
                label={t(`options.${g}`)}
                selected={form.values.relationshipGoal === g}
                onPress={() => form.setField('relationshipGoal', g)}
              />
            ))}
          </View>
          <TextField
            label={t('profileSetup.country')}
            value={form.values.country}
            onChangeText={(v) => form.setField('country', v.toUpperCase())}
            error={form.errors.country}
            autoCapitalize="characters"
            maxLength={2}
            testID="setup-country"
          />
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('authFlow.ageRange')}
          </Text>
          <View style={[styles.wrap, { marginBottom: spacing.xl }]}>
            {AGE_RANGES.map(([min, max], i) => (
              <Chip
                key={`${min}-${max}`}
                label={max >= 99 ? `${min}+` : `${min}–${max}`}
                selected={ageRange === i}
                onPress={() => setAgeRange(i)}
              />
            ))}
          </View>
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('authFlow.distance')}
          </Text>
          <View style={styles.wrap}>
            {DISTANCES.map((km) => (
              <Chip
                key={km}
                label={`${km} km`}
                selected={distance === km}
                onPress={() => setDistance(km)}
              />
            ))}
          </View>
        </Animated.View>
      ) : null}

      {step === 2 ? (
        <Animated.View entering={FadeInRight} key="s2">
          <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
            {t('profileSetup.interests')} ({form.values.interests.length}/10)
          </Text>
          <View style={styles.wrap}>
            {INTERESTS.map((slug) => (
              <Chip
                key={slug}
                label={slug[0]!.toUpperCase() + slug.slice(1)}
                selected={form.values.interests.includes(slug)}
                onPress={() => toggleInterest(slug)}
              />
            ))}
          </View>
          {form.errors.interests ? (
            <Text variant="caption" tone="danger" style={{ marginTop: spacing.sm }}>
              {form.errors.interests}
            </Text>
          ) : null}
        </Animated.View>
      ) : null}

      <FormMessage text={notice} />
      <View style={{ marginTop: spacing.xxxl, gap: spacing.md }}>
        <Button
          label={step === 2 ? t('profileSetup.finish') : t('common.continue')}
          onPress={next}
          loading={submitting}
          testID="setup-next"
        />
        {step > 0 ? (
          <Button
            label={t('common.back')}
            variant="ghost"
            size="md"
            onPress={() => setStep(step - 1)}
          />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  track: { height: 6, overflow: 'hidden' },
  bar: { height: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
