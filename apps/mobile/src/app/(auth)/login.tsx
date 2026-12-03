import { loginSchema } from '@minglo/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { Button, PreviewBanner, Screen, Text, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { env } from '@/lib/env';
import { useTheme } from '@/theme/ThemeProvider';

export default function Login() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const form = useFormState(loginSchema, { email: '', password: '' });
  const [formError, setFormError] = useState<string | null>(null);

  const submit = () => {
    setFormError(null);
    if (!form.validate()) return;
    if (!env.devPreview) {
      setFormError(t('auth.notAvailable'));
      return;
    }
    router.replace('/(tabs)/match');
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('auth.loginTitle')} subtitle={t('auth.loginSubtitle')} />
      {env.devPreview ? <PreviewBanner text={t('auth.previewNotice')} /> : null}
      <TextField
        label={t('auth.email')}
        icon="mail-outline"
        value={form.values.email}
        onChangeText={(v) => form.setField('email', v)}
        error={form.errors.email}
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
        value={form.values.password}
        onChangeText={(v) => form.setField('password', v)}
        error={form.errors.password}
        autoComplete="current-password"
        textContentType="password"
        testID="login-password"
      />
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
      {formError ? (
        <Text
          variant="footnote"
          tone="danger"
          style={{ marginBottom: spacing.md }}
          accessibilityRole="alert"
        >
          {formError}
        </Text>
      ) : null}
      <Button label={t('auth.login')} onPress={submit} testID="login-submit" />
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
