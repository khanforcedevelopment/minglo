import { coarsenCoordinate } from '@minglo/security';
import type { MyProfile, ProfilePhoto } from '@minglo/types';
import {
  MAX_PROMPT_ANSWERS,
  INTRO_VIDEO_MAX_SECONDS,
  type ProfileUpdateInput,
  preferencesUpdateSchema,
  profileUpdateSchema,
} from '@minglo/validation';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PhotoGrid } from '@/components/profile/PhotoGrid';
import {
  Button,
  Chip,
  GlassCard,
  ListGroup,
  ListItem,
  Screen,
  StateView,
  Text,
  TextField,
} from '@/components/ui';
import { api, useAppConfig } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { languageName } from '@/lib/labels';
import { imageContentType, uploadLocalFile } from '@/lib/media';
import {
  useInvalidateProfile,
  useMyProfile,
  useProfileOptions,
  useSetMyProfile,
} from '@/lib/profile';
import { useTheme } from '@/theme/ThemeProvider';

const GENDERS = ['woman', 'man', 'non_binary', 'other', 'prefer_not_to_say'] as const;
const GOALS = ['long_term', 'short_term', 'friendship', 'figuring_out', 'networking'] as const;
const INTERESTED = ['women', 'men', 'everyone'] as const;
const DISTANCES = [10, 25, 50, 100, 250, 500] as const;
const MAX_TAGS = 10;

interface Draft {
  displayName: string;
  pronouns: string;
  bio: string;
  occupation: string;
  education: string;
  height: string;
  city: string;
  countryCode: string;
  gender: MyProfile['gender'];
  relationshipGoal: MyProfile['relationshipGoal'];
  interests: string[];
  hobbies: string[];
  languages: string[];
  prompts: { prompt: string; answer: string }[];
  interestedIn: MyProfile['preferences']['interestedIn'];
  ageMin: string;
  ageMax: string;
  maxDistanceKm: number;
}

function toDraft(p: MyProfile): Draft {
  return {
    displayName: p.displayName,
    pronouns: p.pronouns ?? '',
    bio: p.bio ?? '',
    occupation: p.occupation ?? '',
    education: p.education ?? '',
    height: p.heightCm ? String(p.heightCm) : '',
    city: p.city ?? '',
    countryCode: p.countryCode,
    gender: p.gender,
    relationshipGoal: p.relationshipGoal,
    interests: p.interests,
    hobbies: p.hobbies,
    languages: p.languages,
    prompts: p.prompts,
    interestedIn: p.preferences.interestedIn,
    ageMin: String(p.preferences.ageMin),
    ageMax: String(p.preferences.ageMax),
    maxDistanceKm: p.preferences.maxDistanceKm,
  };
}

const toggle = (list: string[], value: string, max: number) =>
  list.includes(value)
    ? list.filter((v) => v !== value)
    : list.length < max
      ? [...list, value]
      : list;

/** Edit everything on the profile: photos, intro video, details, prompts, location, preferences. */
export default function EditProfile() {
  const { t, i18n } = useTranslation();
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const options = useProfileOptions();
  const config = useAppConfig();
  const setProfile = useSetMyProfile();
  const invalidate = useInvalidateProfile();

  // Local edits; until the first edit the form mirrors the loaded profile.
  const [edited, setDraft] = useState<Draft | null>(null);
  const draft = edited ?? (profile.data ? toDraft(profile.data) : null);
  const [hobby, setHobby] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null);

  if (profile.isError) {
    return (
      <Screen>
        <ScreenHeader title={t('profile.editProfile')} />
        <StateView
          icon="cloud-offline-outline"
          title={t('states.errorTitle')}
          actionLabel={t('common.retry')}
          onAction={() => void profile.refetch()}
        />
      </Screen>
    );
  }
  if (!profile.data || !draft) {
    return (
      <Screen>
        <ScreenHeader title={t('profile.editProfile')} />
      </Screen>
    );
  }

  const me = profile.data;
  const videoEnabled = config.data?.features['profile.introVideo'] === true;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft({ ...draft, [key]: value });
  const fail = (err: unknown) =>
    setMessage({ text: describeError(err, t).message, tone: 'danger' });

  const addPhoto = async () => {
    setMessage(null);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [4, 5],
      quality: 0.9,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    setPhotoBusy(true);
    try {
      const uploadId = await uploadLocalFile('photo', asset.uri, imageContentType(asset.mimeType));
      await api.profiles.addPhoto(uploadId);
      await invalidate();
      setMessage({ text: t('profileEdit.photoAdded'), tone: 'success' });
    } catch (err) {
      fail(err);
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = async (photo: ProfilePhoto) => {
    setPhotoBusy(true);
    try {
      await api.profiles.removePhoto(photo.id);
      await invalidate();
    } catch (err) {
      fail(err);
    } finally {
      setPhotoBusy(false);
    }
  };

  const movePhoto = async (photo: ProfilePhoto, direction: -1 | 1) => {
    const ids = me.photos.map((p) => p.id);
    const from = ids.indexOf(photo.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    setPhotoBusy(true);
    try {
      const res = await api.profiles.reorderPhotos(ids);
      setProfile({ ...me, photos: res.photos });
    } catch (err) {
      fail(err);
    } finally {
      setPhotoBusy(false);
    }
  };

  const pickVideo = async () => {
    setMessage(null);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      videoMaxDuration: INTRO_VIDEO_MAX_SECONDS,
      allowsEditing: true,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    setVideoBusy(true);
    try {
      const type = asset.mimeType === 'video/quicktime' ? 'video/quicktime' : 'video/mp4';
      const uploadId = await uploadLocalFile('video', asset.uri, type);
      await api.profiles.setIntroVideo(uploadId);
      await invalidate();
    } catch (err) {
      fail(err);
    } finally {
      setVideoBusy(false);
    }
  };

  const removeVideo = async () => {
    setVideoBusy(true);
    try {
      await api.profiles.removeIntroVideo();
      await invalidate();
    } catch (err) {
      fail(err);
    } finally {
      setVideoBusy(false);
    }
  };

  const detectLocation = async () => {
    setMessage(null);
    setLocationBusy(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setMessage({ text: t('profileEdit.locationDenied'), tone: 'danger' });
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      // Only a coarse position (~1 km) ever leaves the device.
      const latitude = coarsenCoordinate(pos.coords.latitude);
      const longitude = coarsenCoordinate(pos.coords.longitude);
      const [place] = await Location.reverseGeocodeAsync({ latitude, longitude }).catch(() => []);
      const countryCode = place?.isoCountryCode?.toUpperCase() ?? draft.countryCode;
      const city = place?.city ?? place?.subregion ?? draft.city;
      await api.profiles.setLocation({
        latitude,
        longitude,
        countryCode,
        city: city || undefined,
      });
      setDraft({ ...draft, countryCode, city: city ?? '' });
      await invalidate();
      setMessage({ text: t('profileEdit.locationSaved'), tone: 'success' });
    } catch (err) {
      fail(err);
    } finally {
      setLocationBusy(false);
    }
  };

  const clearLocation = async () => {
    setLocationBusy(true);
    try {
      await api.profiles.clearLocation();
      await invalidate();
    } catch (err) {
      fail(err);
    } finally {
      setLocationBusy(false);
    }
  };

  const addHobby = () => {
    const value = hobby.trim();
    if (value.length < 2 || draft.hobbies.includes(value) || draft.hobbies.length >= MAX_TAGS) {
      return;
    }
    set('hobbies', [...draft.hobbies, value]);
    setHobby('');
  };

  const togglePrompt = (slug: string) => {
    const exists = draft.prompts.some((p) => p.prompt === slug);
    if (exists)
      set(
        'prompts',
        draft.prompts.filter((p) => p.prompt !== slug),
      );
    else if (draft.prompts.length < MAX_PROMPT_ANSWERS) {
      set('prompts', [...draft.prompts, { prompt: slug, answer: '' }]);
    }
  };

  const save = async () => {
    setMessage(null);
    const update: ProfileUpdateInput = {
      displayName: draft.displayName,
      gender: draft.gender,
      pronouns: draft.pronouns,
      bio: draft.bio,
      countryCode: draft.countryCode.trim().toUpperCase(),
      city: draft.city,
      relationshipGoal: draft.relationshipGoal,
      occupation: draft.occupation,
      education: draft.education,
      heightCm: draft.height.trim() ? Number.parseInt(draft.height, 10) : null,
      languages: draft.languages as NonNullable<ProfileUpdateInput['languages']>,
      interests: draft.interests,
      hobbies: draft.hobbies,
    };
    const parsed = profileUpdateSchema.safeParse(update);
    if (!parsed.success) {
      setMessage({ text: parsed.error.issues[0]?.message ?? '', tone: 'danger' });
      return;
    }
    const prefs = preferencesUpdateSchema.safeParse({
      interestedIn: draft.interestedIn,
      ageMin: Number.parseInt(draft.ageMin, 10),
      ageMax: Number.parseInt(draft.ageMax, 10),
      maxDistanceKm: draft.maxDistanceKm,
    });
    if (!prefs.success) {
      setMessage({ text: t('profileEdit.ageRangeInvalid'), tone: 'danger' });
      return;
    }
    const answers = draft.prompts
      .map((p) => ({ prompt: p.prompt, answer: p.answer.trim() }))
      .filter((p) => p.answer.length > 0);

    setSaving(true);
    try {
      await api.profiles.update(parsed.data);
      await api.profiles.setPrompts({ answers });
      const fresh = await api.profiles.updatePreferences(prefs.data);
      setProfile(fresh);
      setDraft(toDraft(fresh));
      setMessage({ text: t('profileEdit.saved'), tone: 'success' });
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen scroll keyboard>
      <ScreenHeader title={t('profile.editProfile')} />
      <FormMessage text={message?.text ?? null} tone={message?.tone} />

      <Section title={t('profileEdit.photos')} hint={t('profileEdit.photosHint')}>
        <PhotoGrid
          photos={me.photos}
          busy={photoBusy}
          onAdd={() => void addPhoto()}
          onRemove={(p) => void removePhoto(p)}
          onMove={(p, d) => void movePhoto(p, d)}
        />
      </Section>

      <ListGroup title={t('profileEdit.introVideo')}>
        {videoEnabled ? (
          me.introVideo ? (
            <ListItem
              icon="videocam-outline"
              title={t('profileEdit.videoAdded', {
                seconds: Math.round(me.introVideo.durationMs / 1000),
              })}
              subtitle={
                me.introVideo.moderationStatus && me.introVideo.moderationStatus !== 'approved'
                  ? t(`profileEdit.photoStatus.${me.introVideo.moderationStatus}`)
                  : undefined
              }
              right={
                <Button
                  label={t('profileEdit.remove')}
                  size="sm"
                  variant="ghost"
                  loading={videoBusy}
                  onPress={() => void removeVideo()}
                />
              }
            />
          ) : (
            <ListItem
              icon="videocam-outline"
              title={t('profileEdit.addVideo')}
              subtitle={t('profileEdit.videoHint', { seconds: INTRO_VIDEO_MAX_SECONDS })}
              onPress={videoBusy ? undefined : () => void pickVideo()}
              disabled={videoBusy}
            />
          )
        ) : (
          <ListItem
            icon="videocam-outline"
            title={t('profileEdit.addVideo')}
            subtitle={t('common.comingSoon')}
            disabled
          />
        )}
      </ListGroup>

      <Section title={t('profileEdit.about')}>
        <TextField
          label={t('profileSetup.name')}
          value={draft.displayName}
          onChangeText={(v) => set('displayName', v)}
          maxLength={30}
        />
        <TextField
          label={t('profileEdit.pronouns')}
          value={draft.pronouns}
          onChangeText={(v) => set('pronouns', v)}
          maxLength={30}
        />
        <TextField
          label={t('profileEdit.bio')}
          value={draft.bio}
          onChangeText={(v) => set('bio', v)}
          multiline
          maxLength={500}
          placeholder={t('profileEdit.bioPlaceholder')}
        />
        <Text
          variant="caption"
          tone="muted"
          style={{ marginTop: -spacing.md, marginBottom: spacing.lg }}
        >
          {t('profileEdit.noContactInfo')}
        </Text>
      </Section>

      <Section title={t('profileEdit.gender')}>
        <View style={styles.wrap}>
          {GENDERS.map((g) => (
            <Chip
              key={g}
              label={t(`options.${g}`)}
              selected={draft.gender === g}
              onPress={() => set('gender', g)}
            />
          ))}
        </View>
      </Section>

      <Section title={t('profileEdit.goal')}>
        <View style={styles.wrap}>
          {GOALS.map((g) => (
            <Chip
              key={g}
              label={t(`options.${g}`)}
              selected={draft.relationshipGoal === g}
              onPress={() => set('relationshipGoal', draft.relationshipGoal === g ? null : g)}
            />
          ))}
        </View>
      </Section>

      <Section title={t('profileEdit.basics')}>
        <TextField
          label={t('profileEdit.occupation')}
          value={draft.occupation}
          onChangeText={(v) => set('occupation', v)}
          maxLength={80}
        />
        <TextField
          label={t('profileEdit.education')}
          value={draft.education}
          onChangeText={(v) => set('education', v)}
          maxLength={80}
        />
        <TextField
          label={t('profileEdit.height')}
          value={draft.height}
          onChangeText={(v) => set('height', v.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          maxLength={3}
        />
      </Section>

      <Section title={t('profileEdit.interests')} hint={`${draft.interests.length}/${MAX_TAGS}`}>
        <View style={styles.wrap}>
          {(options.data?.interests ?? []).map((i) => (
            <Chip
              key={i.slug}
              label={t(`interests.${i.slug}`, { defaultValue: i.slug })}
              selected={draft.interests.includes(i.slug)}
              onPress={() => set('interests', toggle(draft.interests, i.slug, MAX_TAGS))}
            />
          ))}
        </View>
      </Section>

      <Section title={t('profileEdit.hobbies')} hint={`${draft.hobbies.length}/${MAX_TAGS}`}>
        <TextField
          label={t('profileEdit.addHobby')}
          value={hobby}
          onChangeText={setHobby}
          onSubmitEditing={addHobby}
          returnKeyType="done"
          maxLength={30}
        />
        <View style={styles.wrap}>
          {draft.hobbies.map((h) => (
            <Chip
              key={h}
              label={h}
              icon="close"
              selected
              onPress={() =>
                set(
                  'hobbies',
                  draft.hobbies.filter((x) => x !== h),
                )
              }
            />
          ))}
        </View>
      </Section>

      <Section title={t('profileEdit.languages')} hint={`${draft.languages.length}/${MAX_TAGS}`}>
        <View style={styles.wrap}>
          {(options.data?.languages ?? []).map((code) => (
            <Chip
              key={code}
              label={languageName(code, i18n.language)}
              selected={draft.languages.includes(code)}
              onPress={() => set('languages', toggle(draft.languages, code, MAX_TAGS))}
            />
          ))}
        </View>
      </Section>

      <Section
        title={t('profileEdit.prompts')}
        hint={`${draft.prompts.length}/${MAX_PROMPT_ANSWERS}`}
      >
        <View style={[styles.wrap, { marginBottom: spacing.lg }]}>
          {(options.data?.prompts ?? []).map((slug) => (
            <Chip
              key={slug}
              label={t(`prompts.${slug}`, { defaultValue: slug })}
              selected={draft.prompts.some((p) => p.prompt === slug)}
              onPress={() => togglePrompt(slug)}
            />
          ))}
        </View>
        {draft.prompts.map((p, index) => (
          <TextField
            key={p.prompt}
            label={t(`prompts.${p.prompt}`, { defaultValue: p.prompt })}
            value={p.answer}
            multiline
            maxLength={200}
            onChangeText={(v) =>
              set(
                'prompts',
                draft.prompts.map((x, i) => (i === index ? { ...x, answer: v } : x)),
              )
            }
          />
        ))}
      </Section>

      <Section title={t('profileEdit.location')} hint={t('profileEdit.locationHint')}>
        <TextField
          label={t('profileEdit.city')}
          value={draft.city}
          onChangeText={(v) => set('city', v)}
          maxLength={80}
        />
        <TextField
          label={t('profileEdit.country')}
          value={draft.countryCode}
          onChangeText={(v) => set('countryCode', v.toUpperCase())}
          autoCapitalize="characters"
          maxLength={2}
        />
        <View style={[styles.row, { gap: spacing.sm }]}>
          <View style={styles.flex}>
            <Button
              label={t('profileEdit.useLocation')}
              icon="locate-outline"
              size="md"
              variant="secondary"
              loading={locationBusy}
              onPress={() => void detectLocation()}
            />
          </View>
          {me.hasLocation ? (
            <View style={styles.flex}>
              <Button
                label={t('profileEdit.clearLocation')}
                size="md"
                variant="ghost"
                disabled={locationBusy}
                onPress={() => void clearLocation()}
              />
            </View>
          ) : null}
        </View>
      </Section>

      <Section title={t('profileEdit.preferences')}>
        <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
          {t('profileSetup.interestedIn')}
        </Text>
        <View style={[styles.wrap, { marginBottom: spacing.lg }]}>
          {INTERESTED.map((v) => (
            <Chip
              key={v}
              label={t(`options.${v}`)}
              selected={draft.interestedIn === v}
              onPress={() => set('interestedIn', v)}
            />
          ))}
        </View>
        <View style={[styles.row, { gap: spacing.md }]}>
          <View style={styles.flex}>
            <TextField
              label={t('profileEdit.ageMin')}
              value={draft.ageMin}
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(v) => set('ageMin', v.replace(/[^0-9]/g, ''))}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label={t('profileEdit.ageMax')}
              value={draft.ageMax}
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(v) => set('ageMax', v.replace(/[^0-9]/g, ''))}
            />
          </View>
        </View>
        <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.sm }}>
          {t('profileEdit.maxDistance')}
        </Text>
        <View style={styles.wrap}>
          {DISTANCES.map((d) => (
            <Chip
              key={d}
              label={`${d} km`}
              selected={draft.maxDistanceKm === d}
              onPress={() => set('maxDistanceKm', d)}
            />
          ))}
        </View>
      </Section>

      <View style={{ gap: spacing.sm, marginBottom: spacing.xxl }}>
        <Button label={t('common.save')} loading={saving} onPress={() => void save()} />
        <Button
          label={t('profileEdit.preview')}
          variant="ghost"
          onPress={() => router.push('/profile-preview')}
        />
      </View>
    </Screen>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const { spacing } = useTheme();
  return (
    <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg }}>
      <View style={[styles.row, { justifyContent: 'space-between', marginBottom: spacing.md }]}>
        <Text variant="subtitle">{title}</Text>
        {hint ? (
          <Text variant="caption" tone="muted" style={styles.hint}>
            {hint}
          </Text>
        ) : null}
      </View>
      {children}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  hint: { flexShrink: 1, textAlign: 'right', marginStart: 8 },
});
