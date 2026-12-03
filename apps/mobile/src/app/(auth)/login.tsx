import { loginSchema, phoneSchema, z } from '@minglo/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { FormMessage } from '@/components/FormMessage';
import { type ContactMethod, MethodSwitch } from '@/components/MethodSwitch';
import { Button, Screen, Text, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { api } from '@/lib/api';
import { describeError, handleAuthResult } from '@/lib/auth';
import { getDeviceInfo } from '@/lib/device';
import { useTheme } from '@/theme/ThemeProvider';

const phoneLoginSchema = z.object({ phone: phoneSchema });

export default function Login() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const params = useLocalSearchParams<{ mode?: string }>();
  const [method, setMethod] = useState<ContactMethod>(params.mode === 'phone' ? 'phone' : 'email');
  const emailForm = useFormState(loginSchema, { email: '', password: '' });
  const phoneForm = useFormState(phoneLoginSchema, { phone: '+' });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setFormError(null);
    const form = method === 'email' ? emailForm : phoneForm;
    if (!form.validate()) return;
    setBusy(true);
    try {
      const device = await getDeviceInfo();
      const result =
        method === 'email'
          ? await api.auth.loginEmail({
              ...emailForm.values,
              email: emailForm.values.email.trim(),
              device,
            })
          : await api.auth.loginPhone({ phone: phoneForm.values.phone.trim(), device });
      await handleAuthResult(result);
    } catch (err) {
      setFormError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('auth.loginTitle')} subtitle={t('auth.loginSubtitle')} />
      <MethodSwitch value={method} onChange={setMethod} />
      {method === 'email' ? (
        <>
          <TextField
            label={t('auth.email')}
            icon="mail-outline"
            value={emailForm.values.email}
            onChangeText={(v) => emailForm.setField('email', v)}
            error={emailForm.errors.email}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            testID="login-email"
          />
          <TextField
            label={t('auth.password')}
            icon="lock-closed-outline"
            secure
            value={emailForm.values.password}
            onChangeText={(v) => emailForm.setField('password', v)}
            error={emailForm.errors.password}
            autoComplete="current-password"
            textContentType="password"
            testID="login-password"
          />
        </>
      ) : (
        <>
          <TextField
            label={t('authFlow.phone')}
            icon="call-outline"
            value={phoneForm.values.phone}
            onChangeText={(v) => phoneForm.setField('phone', v.replace(/[^\d+]/g, ''))}
            error={phoneForm.errors.phone}
            keyboardType="phone-pad"
            autoComplete="tel"
            testID="login-phone"
          />
          <Text variant="caption" tone="muted" style={{ marginBottom: spacing.lg }}>
            {t('authFlow.phoneHint')}
          </Text>
        </>
      )}
      <Text
        variant="bodyStrong"
        tone="link"
        align="right"
        onPress={() => router.push('/(auth)/forgot-password')}
        accessibilityRole="link"
        style={{ marginBottom: spacing.xl }}
      >
        {t('auth.forgotPassword')}
      </Text>
      <FormMessage text={formError} />
      <Button
        label={method === 'email' ? t('auth.login') : t('authFlow.sendCode')}
        onPress={() => void submit()}
        loading={busy}
        testID="login-submit"
      />
      <View style={{ marginTop: spacing.lg }}>
        <Button
          label={t('auth.noAccount')}
          variant="ghost"
          size="md"
          onPress={() => router.replace('/(auth)/register')}
        />
      </View>
    </Screen>
  );
}
