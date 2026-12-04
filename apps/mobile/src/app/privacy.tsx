import type { PrivacySettings } from '@minglo/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, Switch } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ListGroup, ListItem, Screen, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useMembership } from '@/lib/membership';
import { MESSAGING_KEY, useMessagingEnabled } from '@/lib/messaging';
import { MY_PROFILE_KEY, useMyProfile } from '@/lib/profile';
import { useTheme } from '@/theme/ThemeProvider';

type Key = keyof PrivacySettings;

const ROWS: {
  key: Key;
  icon:
    | 'eye-outline'
    | 'navigate-outline'
    | 'radio-button-on-outline'
    | 'glasses-outline'
    | 'pause-circle-outline';
}[] = [
  { key: 'showInDiscovery', icon: 'eye-outline' },
  { key: 'hideDistance', icon: 'navigate-outline' },
  { key: 'hideOnlineStatus', icon: 'radio-button-on-outline' },
  { key: 'incognito', icon: 'glasses-outline' },
  { key: 'paused', icon: 'pause-circle-outline' },
];

/** Profile visibility: discovery, distance, online status, incognito, pause, share link. */
export default function Privacy() {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const qc = useQueryClient();
  const profile = useMyProfile();
  const [message, setMessage] = useState<string | null>(null);
  const switchColors = { true: colors.primary, false: colors.border };
  const privacy = profile.data?.privacy;
  const membership = useMembership();
  // Incognito is a Minglo VIP perk; others are sent to the plans instead.
  const incognitoLocked = membership.data ? !membership.data.limits.advancedPrivacy : false;
  const messagingOn = useMessagingEnabled();
  const msgSettings = useQuery({
    queryKey: [...MESSAGING_KEY, 'settings'],
    queryFn: api.messaging.settings,
    enabled: messagingOn,
  });
  const updateReceipts = useMutation({
    mutationFn: (value: boolean) => api.messaging.updateSettings(value),
    onSuccess: (next) => qc.setQueryData([...MESSAGING_KEY, 'settings'], next),
    onError: (err) => setMessage(describeError(err, t).message),
  });

  const update = useMutation({
    mutationFn: (patch: Partial<PrivacySettings>) => api.profiles.updatePrivacy(patch),
    onSuccess: (next) => {
      setMessage(null);
      if (profile.data) qc.setQueryData(MY_PROFILE_KEY, { ...profile.data, privacy: next });
    },
    onError: (err) => setMessage(describeError(err, t).message),
  });

  const shareLink = useQuery({
    queryKey: ['profile', 'share-link'],
    queryFn: api.profiles.shareLink,
    enabled: false,
  });

  const share = async () => {
    try {
      const link = shareLink.data ?? (await shareLink.refetch({ throwOnError: true })).data;
      if (!link) return;
      await Share.share({ message: t('privacy.shareMessage', { url: link.url }) });
    } catch (err) {
      setMessage(describeError(err, t).message);
    }
  };

  const revoke = useMutation({
    mutationFn: api.profiles.revokeShareLink,
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['profile', 'share-link'] });
      setMessage(t('privacy.linkRevoked'));
    },
    onError: (err) => setMessage(describeError(err, t).message),
  });

  return (
    <Screen scroll>
      <ScreenHeader title={t('privacy.title')} />
      <FormMessage text={message} tone={revoke.isSuccess ? 'success' : 'danger'} />

      <ListGroup title={t('privacy.visibility')}>
        {ROWS.map((row) => (
          <ListItem
            key={row.key}
            icon={row.icon}
            title={t(`privacy.${row.key}`)}
            subtitle={
              row.key === 'incognito' && incognitoLocked && !privacy?.incognito
                ? `${t(`privacy.${row.key}Hint`)} · ${t('membership.incognitoVip')}`
                : t(`privacy.${row.key}Hint`)
            }
            right={
              <Switch
                value={privacy?.[row.key] ?? false}
                disabled={!privacy || update.isPending}
                onValueChange={(value) => {
                  if (row.key === 'incognito' && value && incognitoLocked) {
                    router.push('/subscription');
                    return;
                  }
                  update.mutate({ [row.key]: value });
                }}
                trackColor={switchColors}
                accessibilityLabel={t(`privacy.${row.key}`)}
              />
            }
          />
        ))}
      </ListGroup>

      {messagingOn ? (
        <ListGroup title={t('privacy.messaging')}>
          <ListItem
            icon="checkmark-done-outline"
            title={t('privacy.readReceipts')}
            subtitle={t('privacy.readReceiptsHint')}
            right={
              <Switch
                value={msgSettings.data?.readReceipts ?? true}
                disabled={!msgSettings.data || updateReceipts.isPending}
                onValueChange={(value) => updateReceipts.mutate(value)}
                trackColor={switchColors}
                accessibilityLabel={t('privacy.readReceipts')}
              />
            }
          />
        </ListGroup>
      ) : null}

      <ListGroup title={t('privacy.sharing')}>
        <ListItem
          icon="share-social-outline"
          title={t('privacy.shareProfile')}
          subtitle={t('privacy.shareHint')}
          onPress={() => void share()}
        />
        <ListItem
          icon="link-outline"
          title={t('privacy.revokeLink')}
          subtitle={t('privacy.revokeHint')}
          destructive
          onPress={() => revoke.mutate()}
          disabled={revoke.isPending}
        />
      </ListGroup>

      <ListGroup title={t('discoverSettings.title')}>
        <ListItem
          icon="compass-outline"
          title={t('discoverSettings.title')}
          subtitle={t('discoverSettings.subtitle')}
          onPress={() => router.push('/discover-settings')}
        />
      </ListGroup>
      <ListGroup title={t('safety.title')}>
        <ListItem
          icon="ban-outline"
          title={t('safety.blockedTitle')}
          onPress={() => router.push('/blocked')}
        />
      </ListGroup>
      <Text variant="footnote" tone="muted" style={{ marginBottom: spacing.xxl }}>
        {t('privacy.locationNote')}
      </Text>
    </Screen>
  );
}
