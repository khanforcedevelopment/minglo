import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { TabBar } from '@/components/TabBar';
import { useAdsBootstrap } from '@/lib/ads';
import { usePendingInviteClaim } from '@/lib/growth';
import { useRealtimeMessaging } from '@/lib/messaging';
import { usePushRegistration } from '@/lib/push';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

export default function TabsLayout() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const status = useSession((s) => s.status);
  useRealtimeMessaging();
  usePushRegistration();
  usePendingInviteClaim();
  useAdsBootstrap();
  // The main app requires a signed-in account.
  if (status !== 'signedIn') return <Redirect href="/(auth)/welcome" />;
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        animation: 'shift',
      }}
    >
      <Tabs.Screen name="match" options={{ title: t('tabs.match') }} />
      <Tabs.Screen name="discover" options={{ title: t('tabs.discover') }} />
      <Tabs.Screen name="feed" options={{ title: t('tabs.feed') }} />
      <Tabs.Screen name="live" options={{ title: t('tabs.live') }} />
      <Tabs.Screen name="messages" options={{ title: t('tabs.messages') }} />
      <Tabs.Screen name="profile" options={{ title: t('tabs.profile') }} />
    </Tabs>
  );
}
