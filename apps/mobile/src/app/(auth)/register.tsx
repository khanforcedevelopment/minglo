import { Ionicons } from '@expo/vector-icons';
import { registrationSchema } from '@minglo/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { Button, PreviewBanner, PressableScale, Screen, Text, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { env } from '@/lib/env';
import { useTheme } from '@/theme/ThemeProvider';

export default function Register() {
  const { t } = useTranslation();
  const { colors, spacing, radii } = useTheme();
  const form = useFormState(registrationSchema, {
    email: '',
    password: '',
    confirmPassword: '',
    acceptTerms: false as unknown as true,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const accepted = form.values.acceptTerms === true;

  const submit = () => {
    setFormError(null);
    if (!form.validate()) return;
    if (!env.devPreview) {
      setFormError(t('auth.notAvailable'));
      return;
    }
    router.push('/(auth)/verify-otp');
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('auth.registerTitle')} subtitle={t('auth.registerSubtitle')} />
      {env.devPreview ? <PreviewBanner text={t('auth.previewNotice')} /> : null}
      <TextField
        label={t('auth.email')}
        icon="mail-outline"
        value={form.values.email}
        onChangeText={(v) => form.setField('email', v)}
        error={form.errors.email}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        testID="register-email"
      />
      <TextField
        label={t('auth.password')}
        icon="lock-closed-outline"
        secure
        value={form.values.password}
        onChangeText={(v) => form.setField('password', v)}
        error={form.errors.password}
        autoComplete="new-password"
        textContentType="newPassword"
        testID="register-password"
      />
      <TextField
        label={t('auth.confirmPassword')}
        icon="lock-closed-outline"
        secure
        value={form.values.confirmPassword}
        onChangeText={(v) => form.setField('confirmPassword', v)}
        error={form.errors.confirmPassword}
        autoComplete="new-password"
        testID="register-confirm"
      />
      <PressableScale
        haptic="selection"
        onPress={() => form.setField('acceptTerms', !accepted as unknown as true)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: accepted }}
        accessibilityLabel={t('auth.acceptTerms')}
        style={[styles.terms, { marginBottom: spacing.sm }]}
        testID="register-terms"
      >
        <View
          style={[
            styles.box,
            {
              borderRadius: radii.xs,
              borderColor: form.errors.acceptTerms ? colors.danger : colors.borderStrong,
              backgroundColor: accepted ? colors.primary : 'transparent',
            },
          ]}
        >
          {accepted ? <Ionicons name="checkmark" size={16} color={colors.textOnBrand} /> : null}
        </View>
        <Text variant="footnote" tone="secondary" style={styles.flex}>
          {t('auth.acceptTerms')}
        </Text>
      </PressableScale>
      {form.errors.acceptTerms ? (
        <Text variant="caption" tone="danger" style={{ marginBottom: spacing.md }}>
          {form.errors.acceptTerms}
        </Text>
      ) : null}
      {formError ? (
        <Text
          variant="footnote"
          tone="danger"
          style={{ marginVertical: spacing.md }}
          accessibilityRole="alert"
        >
          {formError}
        </Text>
      ) : null}
      <View style={{ marginTop: spacing.lg }}>
        <Button label={t('auth.register')} onPress={submit} testID="register-submit" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  terms: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 24, height: 24, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
});
