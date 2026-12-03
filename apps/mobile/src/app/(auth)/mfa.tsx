import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AuthHeader } from '@/components/AuthHeader';
import { FormMessage } from '@/components/FormMessage';
import { Button, OtpInput, Screen, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError, handleAuthResult } from '@/lib/auth';
import { useAuthFlow } from '@/stores/authFlow';
import { useTheme } from '@/theme/ThemeProvider';

/** Second step for accounts with an authenticator app (or a recovery code). */
export default function MfaChallenge() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const mfaToken = useAuthFlow((s) => s.mfaToken);
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!mfaToken) {
      router.replace('/(auth)/login');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.auth.verifyMfa(
        useRecovery ? { mfaToken, recoveryCode: code.trim() } : { mfaToken, code },
      );
      await handleAuthResult(result);
    } catch (err) {
      setError(describeError(err, t).message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll keyboard edges={['top', 'bottom']}>
      <AuthHeader
        title={t('authFlow.mfaTitle')}
        subtitle={useRecovery ? t('authFlow.recoveryCode') : t('authFlow.mfaSubtitle')}
      />
      {useRecovery ? (
        <TextField
          label={t('authFlow.recoveryCode')}
          icon="key-outline"
          value={code}
          onChangeText={setCode}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="abcd-efgh-jkmn"
          testID="mfa-recovery"
        />
      ) : (
        <OtpInput
          value={code}
          onChange={setCode}
          error={!!error}
          accessibilityLabel={t('authFlow.mfaSubtitle')}
        />
      )}
      <FormMessage text={error} />
      <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
        <Button
          label={t('otp.verify')}
          onPress={() => void submit()}
          disabled={useRecovery ? code.trim().length < 12 : code.length < 6}
          loading={busy}
          testID="mfa-submit"
        />
        <Button
          label={useRecovery ? t('authFlow.useAuthenticator') : t('authFlow.useRecoveryCode')}
          variant="ghost"
          size="md"
          onPress={() => {
            setUseRecovery(!useRecovery);
            setCode('');
            setError(null);
          }}
        />
      </View>
    </Screen>
  );
}
