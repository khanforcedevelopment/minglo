import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ProfileView } from '@/components/profile/ProfileView';
import { ErrorState, Screen, Skeleton, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { useTheme } from '@/theme/ThemeProvider';

/** Your profile exactly as other members see it (approved photos only). */
export default function ProfilePreview() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const preview = useQuery({ queryKey: ['profile', 'preview'], queryFn: api.profiles.preview });

  return (
    <Screen scroll>
      <ScreenHeader title={t('profileEdit.preview')} />
      <Text variant="footnote" tone="secondary" style={{ marginBottom: spacing.lg }}>
        {t('profileEdit.previewHint')}
      </Text>
      {preview.data ? (
        <ProfileView profile={preview.data} />
      ) : preview.isError ? (
        <ErrorState
          title={t('states.errorTitle')}
          actionLabel={t('common.retry')}
          onAction={() => void preview.refetch()}
        />
      ) : (
        <Skeleton height={420} />
      )}
    </Screen>
  );
}
