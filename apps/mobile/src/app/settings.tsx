import { supportedLocales } from '@minglo/config';
import type { SupportedLocale } from '@minglo/types';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, StyleSheet, Switch, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Chip, ListGroup, ListItem, PreviewBanner, Screen, Text } from '@/components/ui';
import { applyLocale } from '@/i18n';
import { openAdPrivacyOptions, useAdsConfig } from '@/lib/ads';
import { api, useApiHealth } from '@/lib/api';
import { env } from '@/lib/env';
import { type ThemePreference, usePreferences } from '@/stores/preferences';
import { unregisterPush } from '@/lib/push';
import { signOutLocally } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

export default function Settings() {
  const { t, i18n } = useTranslation();
  const { colors, spacing } = useTheme();
  const prefs = usePreferences();
  const adsOn = useAdsConfig().data?.enabled === true;
  const health = useApiHealth();
  const [needsRestart, setNeedsRestart] = useState(false);

  const serverStatus = health.isLoading
    ? t('settings.checking')
    : health.isSuccess
      ? t('settings.online')
      : t('settings.offline');
  const switchColors = { true: colors.primary, false: colors.border };

  const logout = async () => {
    // Revoke server-side first (best effort), then always clear local tokens.
    await unregisterPush();
    await api.auth.logout().catch(() => undefined);
    await signOutLocally();
    router.replace('/(auth)/welcome');
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('settings.title')} />

      <ListGroup title={t('settings.appearance')}>
        <View style={[styles.chips, { padding: spacing.lg }]}>
          {(['system', 'light', 'dark'] as ThemePreference[]).map((mode) => (
            <Chip
              key={mode}
              label={t(`settings.${mode}`)}
              selected={prefs.theme === mode}
              onPress={() => prefs.setTheme(mode)}
            />
          ))}
        </View>
        <ListItem
          icon="phone-portrait-outline"
          title={t('settings.haptics')}
          right={
            <Switch
              value={prefs.hapticsEnabled}
              onValueChange={prefs.setHapticsEnabled}
              trackColor={switchColors}
              accessibilityLabel={t('settings.haptics')}
            />
          }
        />
      </ListGroup>

      <ListGroup title={t('pushPrefs.group')}>
        <ListItem
          icon="notifications-outline"
          title={t('pushPrefs.title')}
          onPress={() => router.push('/notification-settings')}
        />
        <ListItem
          icon="person-add-outline"
          title={t('invite.title')}
          onPress={() => router.push('/invite')}
        />
        {adsOn ? (
          <ListItem
            icon="shield-checkmark-outline"
            title={t('ads.privacyChoices')}
            onPress={() => void openAdPrivacyOptions().catch(() => undefined)}
          />
        ) : null}
      </ListGroup>

      <ListGroup title={t('settings.language')}>
        <View style={[styles.chips, { padding: spacing.lg }]}>
          {supportedLocales.map((l) => (
            <Chip
              key={l.code}
              label={l.nativeName}
              selected={i18n.language === l.code}
              onPress={() => {
                prefs.setLocale(l.code as SupportedLocale);
                setNeedsRestart(applyLocale(l.code as SupportedLocale));
              }}
            />
          ))}
        </View>
        {needsRestart ? (
          <View style={{ paddingHorizontal: spacing.lg }}>
            <PreviewBanner text={t('settings.rtlRestart')} />
          </View>
        ) : null}
      </ListGroup>

      <ListGroup title={t('settings.privacy')}>
        <ListItem
          icon="location-outline"
          title={t('settings.hideDistance')}
          subtitle={t('settings.availableLater')}
          right={<Switch value={false} disabled trackColor={switchColors} />}
        />
        <ListItem
          icon="eye-off-outline"
          title={t('settings.hideOnline')}
          subtitle={t('settings.availableLater')}
          right={<Switch value={false} disabled trackColor={switchColors} />}
        />
        <ListItem
          icon="glasses-outline"
          title={t('settings.incognito')}
          subtitle={t('settings.availableLater')}
          right={<Switch value={false} disabled trackColor={switchColors} />}
        />
      </ListGroup>

      <ListGroup title={t('settings.legal')}>
        <ListItem
          icon="document-text-outline"
          title={t('settings.terms')}
          onPress={() => void Linking.openURL(`${env.legalBaseUrl}/terms`)}
        />
        <ListItem
          icon="lock-closed-outline"
          title={t('settings.privacyPolicy')}
          onPress={() => void Linking.openURL(`${env.legalBaseUrl}/privacy`)}
        />
        <ListItem
          icon="people-outline"
          title={t('settings.guidelines')}
          onPress={() => void Linking.openURL(`${env.legalBaseUrl}/community-guidelines`)}
        />
      </ListGroup>

      <ListGroup title={t('settings.account')}>
        <ListItem
          icon="refresh-outline"
          title={t('settings.replayOnboarding')}
          onPress={() => {
            prefs.resetOnboarding();
            router.replace('/(auth)/onboarding');
          }}
        />
        <ListItem
          icon="shield-checkmark-outline"
          title={t('security.title')}
          onPress={() => router.push('/security')}
        />
        <ListItem
          icon="log-out-outline"
          title={t('settings.logout')}
          onPress={() =>
            Alert.alert(t('settings.logout'), t('security.logoutConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('settings.logout'), style: 'destructive', onPress: () => void logout() },
            ])
          }
        />
        <ListItem
          icon="trash-outline"
          title={t('settings.deleteAccount')}
          destructive
          onPress={() => router.push('/security')}
        />
      </ListGroup>

      <ListGroup>
        <ListItem
          icon="pulse-outline"
          title={t('settings.serverStatus')}
          subtitle={env.apiUrl}
          right={
            <View style={styles.status}>
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: health.isSuccess
                      ? colors.success
                      : health.isLoading
                        ? colors.warning
                        : colors.danger,
                  },
                ]}
              />
              <Text variant="caption" tone="secondary">
                {serverStatus}
              </Text>
            </View>
          }
          onPress={() => void health.refetch()}
        />
        <ListItem
          icon="information-circle-outline"
          title={t('settings.version')}
          right={
            <Text
              variant="caption"
              tone="muted"
            >{`${Constants.expoConfig?.version ?? '0.0.0'} · ${env.appEnv}`}</Text>
          }
        />
      </ListGroup>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  status: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, marginEnd: 6 },
});
