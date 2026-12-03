import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, View } from 'react-native';
import { api } from '@/lib/api';
import { describeError, handleAuthResult } from '@/lib/auth';
import { getDeviceInfo } from '@/lib/device';
import { FormMessage } from './FormMessage';
import { Button } from './ui';

/**
 * Sign in with Apple uses the native iOS sheet; the backend verifies the
 * identity token against Apple's keys. Google sign-in needs OAuth client ids
 * and a native SDK configured with them, so it stays disabled until then.
 */
export function SocialButtons() {
  const { t } = useTranslation();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    void AppleAuthentication.isAvailableAsync()
      .then(setAppleAvailable)
      .catch(() => setAppleAvailable(false));
  }, []);

  const signInWithApple = async () => {
    setError(null);
    setBusy(true);
    try {
      const rawNonce = Crypto.randomUUID();
      const hashedNonce = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        rawNonce,
      );
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashedNonce,
      });
      if (!credential.identityToken) throw new Error('missing identity token');
      const result = await api.auth.apple({
        identityToken: credential.identityToken,
        rawNonce,
        device: await getDeviceInfo(),
      });
      await handleAuthResult(result);
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_REQUEST_CANCELED') return;
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button
            label="Google"
            variant="outline"
            icon="logo-google"
            size="md"
            disabled
            accessibilityHint={t('authFlow.socialNotConfigured')}
          />
        </View>
        {Platform.OS === 'ios' ? (
          <View style={styles.flex}>
            <Button
              label="Apple"
              variant="outline"
              icon="logo-apple"
              size="md"
              disabled={!appleAvailable}
              loading={busy}
              onPress={() => void signInWithApple()}
            />
          </View>
        ) : null}
      </View>
      <FormMessage text={error} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
});
