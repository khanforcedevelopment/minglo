import { Ionicons } from '@expo/vector-icons';
import type { PostVisibility } from '@minglo/types';
import { MAX_POST_PHOTOS } from '@minglo/validation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, Chip, IconButton, Screen, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { imageContentType, uploadLocalFile } from '@/lib/media';
import { SOCIAL_KEY } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

const VISIBILITIES: PostVisibility[] = ['public', 'followers', 'friends', 'private'];
const VIDEO_MAX_SECONDS = 60;

interface Picked {
  uri: string;
  kind: 'photo' | 'video';
  mime?: string | null;
}

/** Write a text, photo or short video post. */
export default function Compose() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors, spacing, radii } = useTheme();
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [community, setCommunity] = useState<string | null>(null);
  const [media, setMedia] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const communities = useQuery({
    queryKey: [...SOCIAL_KEY, 'communities'],
    queryFn: api.social.communities,
  });
  const joined = (communities.data ?? []).filter((c) => c.joined);
  const hasVideo = media.some((m) => m.kind === 'video');

  const pickPhotos = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_POST_PHOTOS - media.length,
      quality: 0.9,
    });
    if (result.canceled) return;
    const picked = result.assets.map((a) => ({
      uri: a.uri,
      kind: 'photo' as const,
      mime: a.mimeType,
    }));
    setMedia([...media, ...picked].slice(0, MAX_POST_PHOTOS));
  };

  const pickVideo = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      videoMaxDuration: VIDEO_MAX_SECONDS,
      allowsEditing: true,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    if (asset.duration && asset.duration > VIDEO_MAX_SECONDS * 1000) {
      setError(t('social.videoTooLong', { seconds: VIDEO_MAX_SECONDS }));
      return;
    }
    setMedia([{ uri: asset.uri, kind: 'video', mime: asset.mimeType }]);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const mediaUploadIds: string[] = [];
      for (const m of media) {
        mediaUploadIds.push(
          m.kind === 'photo'
            ? await uploadLocalFile('photo', m.uri, imageContentType(m.mime))
            : await uploadLocalFile(
                'video',
                m.uri,
                m.mime === 'video/quicktime' ? 'video/quicktime' : 'video/mp4',
              ),
        );
      }
      await api.social.create({
        body: body.trim() || undefined,
        visibility,
        community: community ?? undefined,
        mediaUploadIds,
      });
      await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'list'] });
      router.back();
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  const canPost = !busy && (body.trim().length > 0 || media.length > 0);
  return (
    <Screen keyboard>
      <ScreenHeader title={t('social.compose')} close />
      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxxl, gap: spacing.md }}
        keyboardShouldPersistTaps="handled"
      >
        <TextField
          label={t('social.composeLabel')}
          placeholder={t('social.composePlaceholder')}
          value={body}
          onChangeText={setBody}
          multiline
          maxLength={2000}
          style={{ minHeight: 120, textAlignVertical: 'top' }}
        />
        <Text variant="caption" tone="secondary" align="right">
          {body.length}/2000
        </Text>
        {media.length > 0 ? (
          <ScrollView horizontal contentContainerStyle={{ gap: spacing.sm }}>
            {media.map((m, i) => (
              <View key={m.uri} style={{ width: 96, height: 120 }}>
                {m.kind === 'photo' ? (
                  <Image
                    source={{ uri: m.uri }}
                    style={{ width: 96, height: 120, borderRadius: radii.sm }}
                  />
                ) : (
                  <View
                    style={[
                      styles.video,
                      { borderRadius: radii.sm, backgroundColor: colors.surface },
                    ]}
                  >
                    <Ionicons name="videocam" size={28} color={colors.textMuted} />
                  </View>
                )}
                <View style={styles.remove}>
                  <IconButton
                    icon="close"
                    size={28}
                    accessibilityLabel={t('social.removeMedia')}
                    onPress={() => setMedia(media.filter((_, j) => j !== i))}
                  />
                </View>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View style={[styles.row, { gap: spacing.sm }]}>
          <Chip
            label={t('social.addPhotos', { max: MAX_POST_PHOTOS })}
            icon="images-outline"
            onPress={
              hasVideo || media.length >= MAX_POST_PHOTOS ? undefined : () => void pickPhotos()
            }
          />
          <Chip
            label={t('social.addVideo', { seconds: VIDEO_MAX_SECONDS })}
            icon="videocam-outline"
            onPress={media.length > 0 ? undefined : () => void pickVideo()}
          />
        </View>
        <Text variant="caption" tone="secondary">
          {t('social.mediaReviewNote')}
        </Text>
        <Text variant="subtitle">{t('social.whoCanSee')}</Text>
        <View style={styles.wrap}>
          {VISIBILITIES.map((v) => (
            <Chip
              key={v}
              label={t(`social.visibility.${v}`)}
              selected={visibility === v}
              onPress={() => setVisibility(v)}
            />
          ))}
        </View>
        {joined.length > 0 ? (
          <>
            <Text variant="subtitle">{t('social.postTo')}</Text>
            <View style={styles.wrap}>
              <Chip
                label={t('social.myFeed')}
                selected={community === null}
                onPress={() => setCommunity(null)}
              />
              {joined.map((c) => (
                <Chip
                  key={c.slug}
                  label={t(`interests.${c.slug}`, { defaultValue: c.slug })}
                  selected={community === c.slug}
                  onPress={() => setCommunity(c.slug)}
                />
              ))}
            </View>
          </>
        ) : null}
        <FormMessage text={error} />
        <Button
          label={t('social.post')}
          loading={busy}
          disabled={!canPost}
          onPress={() => void submit()}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  video: { width: 96, height: 120, alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 4, right: 4 },
});
