import type { SelfieChallenge } from '@minglo/types';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  Button,
  GlassCard,
  ListGroup,
  ListItem,
  Screen,
  Text,
  VerifiedBadge,
} from '@/components/ui';
import { api, useAppConfig } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { imageContentType, uploadLocalFile } from '@/lib/media';
import { useInvalidateProfile, useMyProfile } from '@/lib/profile';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Selfie verification: copy a random pose in a live front-camera photo. A
 * person reviews it; the badge only appears once a request is approved.
 * Identity (document) verification stays disabled until a provider is chosen.
 */
export default function Verify() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const config = useAppConfig();
  const invalidate = useInvalidateProfile();
  const [challenge, setChallenge] = useState<SelfieChallenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null);

  const selfieEnabled = config.data?.features['verification.selfie'] === true;
  const state = profile.data?.verification.selfie ?? 'none';
  const fail = (err: unknown) =>
    setMessage({ text: describeError(err, t).message, tone: 'danger' });

  const start = async () => {
    setMessage(null);
    setBusy(true);
    try {
      setChallenge(await api.profiles.selfieChallenge());
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const capture = async () => {
    if (!challenge) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setMessage({ text: t('verify.cameraDenied'), tone: 'danger' });
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      cameraType: ImagePicker.CameraType.front,
      quality: 0.85,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    setBusy(true);
    try {
      const uploadId = await uploadLocalFile('selfie', asset.uri, imageContentType(asset.mimeType));
      await api.profiles.submitSelfie(uploadId, challenge.challengeId);
      setChallenge(null);
      await invalidate();
      setMessage({ text: t('verify.submitted'), tone: 'success' });
    } catch (err) {
      setChallenge(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('verify.title')} />
      <Text variant="footnote" tone="secondary" style={{ marginBottom: spacing.lg }}>
        {t('verify.body')}
      </Text>
      <FormMessage text={message?.text ?? null} tone={message?.tone} />

      {state === 'approved' ? (
        <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <VerifiedBadge size={22} />
            <Text variant="bodyStrong">{t('verify.approved')}</Text>
          </View>
        </GlassCard>
      ) : null}

      {challenge ? (
        <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.lg, gap: spacing.md }}>
          <Text variant="caption" tone="secondary">
            {t('verify.copyPose')}
          </Text>
          <Text variant="title2">
            {t(`verify.poses.${challenge.pose}`, { defaultValue: challenge.pose })}
          </Text>
          <Text variant="footnote" tone="muted">
            {t('verify.poseHint')}
          </Text>
          <Button
            label={t('verify.takeSelfie')}
            icon="camera-outline"
            loading={busy}
            onPress={() => void capture()}
          />
        </GlassCard>
      ) : null}

      <ListGroup title={t('verify.methods')}>
        <ListItem
          icon="happy-outline"
          title={t('verify.selfie')}
          subtitle={!selfieEnabled ? t('common.comingSoon') : t(`verify.state.${state}`)}
          disabled={!selfieEnabled || state === 'pending' || state === 'approved' || busy}
          onPress={
            selfieEnabled && (state === 'none' || state === 'rejected') && !challenge
              ? () => void start()
              : undefined
          }
        />
        <ListItem
          icon="card-outline"
          title={t('verify.identity')}
          subtitle={t('verify.identityUnavailable')}
          disabled
        />
      </ListGroup>
      <Text variant="footnote" tone="muted" style={{ marginBottom: spacing.xxl }}>
        {t('verify.privacyNote')}
      </Text>
    </Screen>
  );
}
