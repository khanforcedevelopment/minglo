import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PostList } from '@/components/social/PostList';
import { Screen } from '@/components/ui';
import { api } from '@/lib/api';

/** Posts you saved. Only you can see this list. */
export default function SavedPosts() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('social.savedPosts')} />
      <PostList
        listKey={['saved']}
        fetchPage={(cursor) => api.social.saved(cursor, 20)}
        emptyTitle={t('social.emptySavedTitle')}
        emptyBody={t('social.emptySavedBody')}
      />
    </Screen>
  );
}
