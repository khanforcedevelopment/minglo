import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '@/components/ScreenHeader';
import { EmptyState, Screen } from '@/components/ui';

export default function Notifications() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('notifications.title')} />
      <EmptyState
        icon="notifications-outline"
        title={t('notifications.emptyTitle')}
        body={t('notifications.emptyBody')}
      />
    </Screen>
  );
}
