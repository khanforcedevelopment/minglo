import { forgotPasswordSchema } from '@minglo/validation';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthHeader } from '@/components/AuthHeader';
import { Button, PreviewBanner, Screen, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';

export default function ForgotPassword() {
  const { t } = useTranslation();
  const form = useFormState(forgotPasswordSchema, { email: '' });
  const [submitted, setSubmitted] = useState(false);

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('auth.forgotTitle')} subtitle={t('auth.forgotSubtitle')} />
      {submitted ? <PreviewBanner text={t('auth.linkSentPreview')} /> : null}
      <TextField
        label={t('auth.email')}
        icon="mail-outline"
        value={form.values.email}
        onChangeText={(v) => form.setField('email', v)}
        error={form.errors.email}
        autoCapitalize="none"
        keyboardType="email-address"
        testID="forgot-email"
      />
      <Button
        label={t('auth.sendLink')}
        onPress={() => {
          // Phase 2 calls the API here; the UI never reveals whether an email is registered.
          if (form.validate()) setSubmitted(true);
        }}
        testID="forgot-submit"
      />
    </Screen>
  );
}
