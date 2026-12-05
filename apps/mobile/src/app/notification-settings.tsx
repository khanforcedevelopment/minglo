import type { NotificationPreferences } from '@minglo/types';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ListGroup, ListItem, Screen, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { PREFS_KEY, useNotificationPreferences } from '@/lib/growth';
import { useTheme } from '@/theme/ThemeProvider';

const ROWS: { key: keyof NotificationPreferences; icon: Parameters<typeof ListItem>[0]['icon'] }[] =
  [
    { key: 'messages', icon: 'chatbubble-outline' },
    { key: 'matches', icon: 'heart-outline' },
    { key: 'calls', icon: 'call-outline' },
    { key: 'gifts', icon: 'gift-outline' },
    { key: 'social', icon: 'people-outline' },
    { key: 'live', icon: 'radio-outline' },
    { key: 'rewards', icon: 'trophy-outline' },
    { key: 'marketing', icon: 'megaphone-outline' },
  ];

/** Which push notifications this member gets. Marketing is off unless they turn it on. */
export default function NotificationSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors } = useTheme();
  const prefs = useNotificationPreferences();
  const [error, setError] = useState<string | null>(null);

  const toggle = async (key: keyof NotificationPreferences, value: boolean) => {
    const before = prefs.data;
    if (!before) return;
    qc.setQueryData(PREFS_KEY, { ...before, [key]: value });
    setError(null);
    try {
      qc.setQueryData(PREFS_KEY, await api.notificationPreferences.update({ [key]: value }));
    } catch (err) {
      qc.setQueryData(PREFS_KEY, before);
      setError(describeError(err, t).message);
    }
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('pushPrefs.title')} />
      {prefs.data ? (
        <ListGroup title={t('pushPrefs.section')}>
          {ROWS.map((r) => (
            <ListItem
              key={r.key}
              icon={r.icon}
              title={t(`pushPrefs.${r.key}`)}
              right={
                <Switch
                  value={prefs.data[r.key]}
                  onValueChange={(v) => void toggle(r.key, v)}
                  trackColor={{ true: colors.primary, false: colors.border }}
                  accessibilityLabel={t(`pushPrefs.${r.key}`)}
                />
              }
            />
          ))}
        </ListGroup>
      ) : (
        <Skeleton height={320} />
      )}
      <FormMessage text={error} tone="danger" />
    </Screen>
  );
}
