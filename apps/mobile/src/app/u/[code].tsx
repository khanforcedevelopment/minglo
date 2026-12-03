import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ProfileView } from '@/components/profile/ProfileView';
import { ErrorState, Screen, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';

/**
 * Opened from a share link (minglo://u/<code>). Requires a signed-in member;
 * there is no public web profile.
 */
export default function SharedProfile() {
  const { t } = useTranslation();
  const { code } = useLocalSearchParams<{ code: string }>();
  const shared = useQuery({
    queryKey: ['profile', 'shared', code],
    queryFn: () => api.profiles.openShared(String(code)),
    enabled: !!code,
    retry: false,
  });

  return (
    <Screen scroll>
      <ScreenHeader title={t('profileView.sharedTitle')} />
      {shared.data ? (
        <ProfileView profile={shared.data} />
      ) : shared.isError ? (
        <ErrorState
          title={describeError(shared.error, t).message}
          actionLabel={t('common.retry')}
          onAction={() => void shared.refetch()}
        />
      ) : (
        <Skeleton height={420} />
      )}
    </Screen>
  );
}
