import { phoneSchema, registrationSchema, z } from '@minglo/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { type ContactMethod, MethodSwitch } from '@/components/MethodSwitch';
import { TermsCheckbox } from '@/components/TermsCheckbox';
import { Button, Screen, Text, TextField } from '@/components/ui';
import { useFormState } from '@/hooks/useFormState';
import { useAuthFlow } from '@/stores/authFlow';
import { useTheme } from '@/theme/ThemeProvider';

const phoneRegistrationSchema = z.object({
  phone: phoneSchema,
  acceptTerms: z.literal(true, { message: 'You must accept the Terms and Privacy Policy' }),
});

/** Step 1 of sign-up: how the person will sign in. Profile details come next. */
export default function Register() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const setDraft = useAuthFlow((s) => s.setDraft);
  const [method, setMethod] = useState<ContactMethod>('email');
  const emailForm = useFormState(registrationSchema, {
    email: '',
    password: '',
    confirmPassword: '',
    acceptTerms: false as unknown as true,
  });
  const phoneForm = useFormState(phoneRegistrationSchema, {
    phone: '+',
    acceptTerms: false as unknown as true,
  });

  const submit = () => {
    if (method === 'email') {
      if (!emailForm.validate()) return;
      setDraft({
        method: 'email',
        email: emailForm.values.email.trim(),
        password: emailForm.values.password,
      });
    } else {
      if (!phoneForm.validate()) return;
      setDraft({ method: 'phone', phone: phoneForm.values.phone.trim() });
    }
    router.push('/(auth)/profile-setup');
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('auth.registerTitle')} subtitle={t('auth.registerSubtitle')} />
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
            keyboardType="email-address"
            autoComplete="email"
            testID="register-email"
          />
          <TextField
            label={t('auth.password')}
            icon="lock-closed-outline"
            secure
            value={emailForm.values.password}
            onChangeText={(v) => emailForm.setField('password', v)}
            error={emailForm.errors.password}
            autoComplete="new-password"
            textContentType="newPassword"
            testID="register-password"
          />
          <TextField
            label={t('auth.confirmPassword')}
            icon="lock-closed-outline"
            secure
            value={emailForm.values.confirmPassword}
            onChangeText={(v) => emailForm.setField('confirmPassword', v)}
            error={emailForm.errors.confirmPassword}
            autoComplete="new-password"
            testID="register-confirm"
          />
          <TermsCheckbox
            checked={emailForm.values.acceptTerms === true}
            onChange={(v) => emailForm.setField('acceptTerms', v as unknown as true)}
            error={emailForm.errors.acceptTerms}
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
            textContentType="telephoneNumber"
            testID="register-phone"
          />
          <Text variant="caption" tone="muted" style={{ marginBottom: spacing.lg }}>
            {t('authFlow.phoneHint')}
          </Text>
          <TermsCheckbox
            checked={phoneForm.values.acceptTerms === true}
            onChange={(v) => phoneForm.setField('acceptTerms', v as unknown as true)}
            error={phoneForm.errors.acceptTerms}
          />
        </>
      )}
      <View style={{ marginTop: spacing.lg }}>
        <Button label={t('common.continue')} onPress={submit} testID="register-submit" />
      </View>
    </Screen>
  );
}
