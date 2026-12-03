import { otpSchema } from '@minglo/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { Button, OtpInput, PreviewBanner, Screen, Text } from '@/components/ui';
import { env } from '@/lib/env';
import { useTheme } from '@/theme/ThemeProvider';

const RESEND_SECONDS = 30;

export default function VerifyOtp() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const verify = () => {
    const parsed = otpSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid code');
      return;
    }
    if (!env.devPreview) {
      setError(t('auth.notAvailable'));
      return;
    }
    router.replace('/(auth)/profile-setup');
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={t('otp.title')} subtitle={t('otp.subtitle')} />
      {env.devPreview ? <PreviewBanner text={t('auth.previewNotice')} /> : null}
      <OtpInput
        value={code}
        onChange={(v) => {
          setCode(v);
          setError(null);
        }}
        error={!!error}
        accessibilityLabel={t('otp.subtitle')}
      />
      {error ? (
        <Text
          variant="footnote"
          tone="danger"
          align="center"
          style={{ marginTop: spacing.md }}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: spacing.xxl, gap: spacing.md }}>
        <Button
          label={t('otp.verify')}
          onPress={verify}
          disabled={code.length < 6}
          testID="otp-verify"
        />
        <Button
          label={seconds > 0 ? t('otp.resendIn', { seconds }) : t('otp.resend')}
          variant="ghost"
          size="md"
          disabled={seconds > 0}
          onPress={() => setSeconds(RESEND_SECONDS)}
        />
      </View>
    </Screen>
  );
}
