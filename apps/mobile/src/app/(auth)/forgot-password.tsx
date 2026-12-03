import { emailSchema, phoneSchema, z } from '@minglo/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthHeader } from '@/components/AuthHeader';
import { FormMessage } from '@/components/FormMessage';
import { type ContactMethod, MethodSwitch } from '@/components/MethodSwitch';
import { Button, Screen, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useAuthFlow } from '@/stores/authFlow';

const emailOnly = z.object({ email: emailSchema });
const phoneOnly = z.object({ phone: phoneSchema });

/** Sends a reset code. The response looks the same whether or not an account exists. */
export default function ForgotPassword() {
  const { t } = useTranslation();
  const setChallenge = useAuthFlow((s) => s.setChallenge);
  const [method, setMethod] = useState<ContactMethod>('email');
  const emailForm = useFormState(emailOnly, { email: '' });
  const phoneForm = useFormState(phoneOnly, { phone: '+' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!(method === 'email' ? emailForm.validate() : phoneForm.validate())) return;
    setBusy(true);
    try {
      const challenge = await api.auth.forgotPassword(
        method === 'email'
          ? { email: emailForm.values.email.trim() }
          : { phone: phoneForm.values.phone.trim() },
      );
      setChallenge(challenge, 'password_reset');
      router.push('/(auth)/reset-password');
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('auth.forgotTitle')} subtitle={t('authFlow.forgotSubtitle')} />
      <MethodSwitch value={method} onChange={setMethod} />
      {method === 'email' ? (
        <TextField
          label={t('auth.email')}
          icon="mail-outline"
          value={emailForm.values.email}
          onChangeText={(v) => emailForm.setField('email', v)}
          error={emailForm.errors.email}
          autoCapitalize="none"
          keyboardType="email-address"
          autoComplete="email"
          testID="forgot-email"
        />
      ) : (
        <TextField
          label={t('authFlow.phone')}
          icon="call-outline"
          value={phoneForm.values.phone}
          onChangeText={(v) => phoneForm.setField('phone', v.replace(/[^\d+]/g, ''))}
          error={phoneForm.errors.phone}
          keyboardType="phone-pad"
          testID="forgot-phone"
        />
      )}
      <FormMessage text={error} />
      <Button
        label={t('authFlow.sendCode')}
        onPress={() => void submit()}
        loading={busy}
        testID="forgot-submit"
      />
    </Screen>
  );
}
