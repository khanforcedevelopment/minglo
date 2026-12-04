import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PostList } from '@/components/social/PostList';
import { Button, Screen, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { SOCIAL_KEY } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

/** An interest community: join or leave, and its posts. */
export default function CommunityScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { spacing } = useTheme();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const value = String(slug ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({
    queryKey: [...SOCIAL_KEY, 'communities'],
    queryFn: api.social.communities,
  });
  const community = list.data?.find((c) => c.slug === value);
  const name = t(`interests.${value}`, { defaultValue: value });

  const toggle = async () => {
    if (!community) return;
    setBusy(true);
    setError(null);
    try {
      if (community.joined) await api.social.leaveCommunity(value);
      else await api.social.joinCommunity(value);
      await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'communities'] });
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScreenHeader title={name} />
      <PostList
        listKey={['community', value]}
        fetchPage={(cursor) => api.social.communityPosts(value, cursor, 20)}
        emptyTitle={t('social.emptyCommunity')}
        header={
          community ? (
            <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
              <Text variant="footnote" tone="secondary">
                {t('social.members', { count: community.memberCount })}
              </Text>
              <Button
                label={t(community.joined ? 'social.leave' : 'social.join')}
                variant={community.joined ? 'outline' : 'primary'}
                loading={busy}
                onPress={() => void toggle()}
              />
              <FormMessage text={error} />
            </View>
          ) : null
        }
      />
    </Screen>
  );
}
