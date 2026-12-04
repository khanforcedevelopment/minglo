import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PostList } from '@/components/social/PostList';
import { Screen } from '@/components/ui';
import { api } from '@/lib/api';

/** Posts with one hashtag, newest first. */
export default function HashtagPosts() {
  const { t } = useTranslation();
  const { tag } = useLocalSearchParams<{ tag: string }>();
  const value = String(tag ?? '').toLowerCase();
  return (
    <Screen>
      <ScreenHeader title={`#${value}`} />
      <PostList
        listKey={['hashtag', value]}
        fetchPage={(cursor) => api.social.hashtag(value, cursor, 20)}
        emptyTitle={t('social.emptyHashtag')}
      />
    </Screen>
  );
}
