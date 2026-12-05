import { otpSchema } from '@minglo/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { FormMessage } from '@/components/FormMessage';
import { Button, OtpInput, PreviewBanner, Screen, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { analytics } from '@/lib/growth';
import { describeError, handleAuthResult } from '@/lib/auth';
import { getDeviceInfo } from '@/lib/device';
import { useAuthFlow } from '@/stores/authFlow';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

const secondsUntil = (iso: string | undefined) =>
  iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)) : 0;

/**
 * Code entry for sign-up verification, phone sign-in, new-device step-up and
 * contact changes (email/phone) from the security screen.
 */
export default function VerifyOtp() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const { challenge, challengeReason, setChallenge } = useAuthFlow();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(() => secondsUntil(challenge?.resendAvailableAt));

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  if (!challenge) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AuthHeader title={t('otp.title')} />
        <Button
          label={t('common.back')}
          variant="ghost"
          onPress={() => router.replace('/(auth)/welcome')}
        />
      </Screen>
    );
  }

  const isContactChange =
    challenge.purpose === 'verify_email' || challenge.purpose === 'verify_phone';
  const title =
    challengeReason === 'suspicious_login' ? t('authFlow.suspiciousTitle') : t('otp.title');
  const subtitle =
    challengeReason === 'suspicious_login'
      ? t('authFlow.suspiciousBody', { destination: challenge.destination })
      : t('authFlow.codeSentTo', { destination: challenge.destination });

  const verify = async () => {
    const parsed = otpSchema.safeParse(code);
    if (!parsed.success) {
      setError(t('authFlow.errors.invalidCode'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (isContactChange) {
        const user =
          challenge.purpose === 'verify_email'
            ? await api.me.confirmEmailChange(challenge.challengeId, code)
            : await api.me.confirmPhoneChange(challenge.challengeId, code);
        useSession.getState().setUser(user);
        router.back();
        return;
      }
      const result = await api.auth.verifyOtp({
        challengeId: challenge.challengeId,
        code,
        device: await getDeviceInfo(),
      });
      if (challenge.purpose === 'register') {
        analytics.track('signup.completed', {
          method: challenge.channel === 'email' ? 'email' : 'phone',
        });
        void analytics.flush();
      }
      await handleAuthResult(result);
    } catch (err) {
      setError(describeError(err, t).message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      const next = await api.auth.resendOtp(challenge.challengeId);
      setChallenge({ ...challenge, ...next, destination: challenge.destination }, challengeReason);
      setSeconds(secondsUntil(next.resendAvailableAt));
    } catch (err) {
      setError(describeError(err, t).message);
    }
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader title={title} subtitle={subtitle} />
      {challenge.devCode ? (
        <PreviewBanner text={t('authFlow.devCode', { code: challenge.devCode })} />
      ) : null}
      <OtpInput
        value={code}
        onChange={(v) => {
          setCode(v);
          setError(null);
        }}
        error={!!error}
        accessibilityLabel={subtitle}
      />
      <FormMessage text={error} />
      <View style={{ marginTop: spacing.xxl, gap: spacing.md }}>
        <Button
          label={t('otp.verify')}
          onPress={() => void verify()}
          disabled={code.length < 6}
          loading={busy}
          testID="otp-verify"
        />
        {isContactChange ? null : (
          <Button
            label={seconds > 0 ? t('otp.resendIn', { seconds }) : t('otp.resend')}
            variant="ghost"
            size="md"
            disabled={seconds > 0}
            onPress={() => void resend()}
          />
        )}
        <Text variant="caption" tone="muted" align="center">
          {t('authFlow.neverShare')}
        </Text>
      </View>
    </Screen>
  );
}
