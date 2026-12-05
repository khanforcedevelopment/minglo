import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ConnectActions } from '@/components/discover/ConnectActions';
import { ProfileView } from '@/components/profile/ProfileView';
import { ReportPanel } from '@/components/safety/ReportPanel';
import { ErrorState, ListGroup, ListItem, Screen, Skeleton } from '@/components/ui';
import { noteBreak, useAdsConfig } from '@/lib/ads';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useDiscoverEnabled } from '@/lib/discover';

/** Another member's full profile with unmatch, block and report. */
export default function MemberProfile() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { userId, matchId } = useLocalSearchParams<{ userId: string; matchId?: string }>();
  const discover = useDiscoverEnabled();
  const [reporting, setReporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Closing a profile is a natural break; an interstitial may follow on the next
  // screen if every frequency rule allows it (never on call, safety or report screens).
  const ads = useAdsConfig().data;
  const adsRef = useRef(ads);
  useEffect(() => {
    adsRef.current = ads;
  }, [ads]);
  useEffect(() => () => void setTimeout(() => noteBreak(adsRef.current), 600), []);
  const profile = useQuery({
    queryKey: ['profile', 'member', userId],
    queryFn: () => api.profiles.get(String(userId)),
    enabled: !!userId,
    retry: false,
  });

  const leave = () => {
    void qc.invalidateQueries({ queryKey: ['match'] });
    void qc.invalidateQueries({ queryKey: ['discover'] });
    if (router.canGoBack()) router.back();
    else router.replace(discover ? '/(tabs)/discover' : '/(tabs)/match');
  };

  const confirm = (title: string, body: string, action: () => Promise<void>) =>
    Alert.alert(title, body, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: title,
        style: 'destructive',
        onPress: () => {
          action().then(leave, (err: unknown) => setMessage(describeError(err, t).message));
        },
      },
    ]);

  const name = profile.data?.displayName ?? '';

  return (
    <Screen scroll keyboard>
      <ScreenHeader title={name} />
      <FormMessage text={message} />
      {discover && profile.data ? <ConnectActions userId={String(userId)} name={name} /> : null}
      {profile.data ? (
        <ProfileView profile={profile.data} />
      ) : profile.isError ? (
        <ErrorState title={describeError(profile.error, t).message} />
      ) : (
        <Skeleton height={420} />
      )}

      {reporting ? (
        <ReportPanel
          userId={String(userId)}
          context={matchId ? 'match' : 'profile'}
          onDone={() => {
            setReporting(false);
            Alert.alert(t('safety.reportThanks'));
            leave();
          }}
        />
      ) : null}

      <ListGroup>
        {matchId ? (
          <ListItem
            icon="heart-dislike-outline"
            title={t('safety.unmatch')}
            subtitle={t('safety.unmatchHint')}
            onPress={() =>
              confirm(t('safety.unmatch'), t('safety.unmatchConfirm', { name }), () =>
                api.match.unmatch(String(matchId)),
              )
            }
          />
        ) : null}
        <ListItem
          icon="ban-outline"
          title={t('safety.block')}
          subtitle={t('safety.blockHint')}
          destructive
          onPress={() =>
            confirm(t('safety.block'), t('safety.blockConfirm', { name }), () =>
              api.safety.block(String(userId)),
            )
          }
        />
        <ListItem
          icon="flag-outline"
          title={t('safety.report')}
          destructive
          onPress={() => setReporting((r) => !r)}
        />
      </ListGroup>
      <ListGroup>
        <ListItem
          icon="shield-checkmark-outline"
          title={t('safety.tipsTitle')}
          subtitle={t('safety.tipsBody')}
        />
      </ListGroup>
    </Screen>
  );
}
