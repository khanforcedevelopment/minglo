import { otpSchema, passwordSchema, z } from '@minglo/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { FormMessage } from '@/components/FormMessage';
import { Button, OtpInput, PreviewBanner, Screen, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useAuthFlow } from '@/stores/authFlow';
import { useTheme } from '@/theme/ThemeProvider';

const resetSchema = z
  .object({ code: otpSchema, newPassword: passwordSchema, confirmPassword: z.string() })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export default function ResetPassword() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const { challenge, reset } = useAuthFlow();
  const form = useFormState(resetSchema, { code: '', newPassword: '', confirmPassword: '' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!challenge || !form.validate()) return;
    setBusy(true);
    try {
      await api.auth.resetPassword({
        challengeId: challenge.challengeId,
        code: form.values.code,
        newPassword: form.values.newPassword,
      });
      reset();
      setDone(true);
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AuthHeader title={t('authFlow.resetTitle')} subtitle={t('authFlow.resetDone')} />
        <Button
          label={t('auth.login')}
          onPress={() => router.replace('/(auth)/login')}
          testID="reset-login"
        />
      </Screen>
    );
  }

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader
        title={t('authFlow.resetTitle')}
        subtitle={t('authFlow.resetSubtitle', { destination: challenge?.destination ?? '' })}
      />
      {challenge?.devCode ? (
        <PreviewBanner text={t('authFlow.devCode', { code: challenge.devCode })} />
      ) : null}
      <OtpInput
        value={form.values.code}
        onChange={(v) => form.setField('code', v)}
        error={!!form.errors.code}
        accessibilityLabel={t('otp.subtitle')}
      />
      <View style={{ height: spacing.xl }} />
      <TextField
        label={t('authFlow.newPassword')}
        icon="lock-closed-outline"
        secure
        value={form.values.newPassword}
        onChangeText={(v) => form.setField('newPassword', v)}
        error={form.errors.newPassword}
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <TextField
        label={t('auth.confirmPassword')}
        icon="lock-closed-outline"
        secure
        value={form.values.confirmPassword}
        onChangeText={(v) => form.setField('confirmPassword', v)}
        error={form.errors.confirmPassword}
        autoComplete="new-password"
      />
      <FormMessage text={error} />
      <Button
        label={t('common.save')}
        onPress={() => void submit()}
        loading={busy}
        testID="reset-submit"
      />
    </Screen>
  );
}
