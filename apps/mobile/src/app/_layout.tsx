import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ErrorBoundaryProps, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo } from 'react';
import { I18nextProvider } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { GiftToast } from '@/components/gifts/GiftToast';
import { useTrackRoute } from '@/lib/ads';
import { ErrorState, OfflineBanner } from '@/components/ui';
import i18n, { initI18n } from '@/i18n';
import { usePreferences } from '@/stores/preferences';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 2, staleTime: 30_000, refetchOnWindowFocus: false } },
});

function AppStack() {
  useTrackRoute();
  const { colors, scheme } = useTheme();
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
  }, [colors.background]);
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade_from_bottom',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" options={{ animation: 'none' }} />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="settings" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="security" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="notifications" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen
          name="subscription"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen name="wallet" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="edit-profile" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="profile-preview" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="privacy" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="verify" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="u/[code]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="matches" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen
          name="match-filters"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen name="member/[userId]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="blocked" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="connections" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="discover-settings" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen
          name="discover-filters"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="compose"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen name="post/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="hashtag/[tag]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="community/[slug]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="saved-posts" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="rewards" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="invite/index" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="invite/[code]" options={{ animation: 'none' }} />
        <Stack.Screen name="i/[code]" options={{ animation: 'none' }} />
        <Stack.Screen name="notification-settings" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="chat/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen
          name="call/[id]"
          options={{ animation: 'fade', presentation: 'fullScreenModal', gestureEnabled: false }}
        />
        <Stack.Screen name="calls" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="live/start" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen
          name="live/[id]"
          options={{ animation: 'fade', presentation: 'fullScreenModal' }}
        />
      </Stack>
      <OfflineBanner />
      <GiftToast />
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  const hydrated = usePreferences((s) => s.hydrated);
  const locale = usePreferences((s) => s.locale);
  // Initialise translations once persisted preferences are loaded (idempotent).
  const i18nReady = useMemo(() => (hydrated ? !!initI18n(locale) : false), [hydrated, locale]);

  const ready = (fontsLoaded || !!fontError) && hydrated && i18nReady;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={styles.flex}>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AppStack />
          </ThemeProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </GestureHandlerRootView>
  );
}

/** Route-level error boundary: shows a friendly error state instead of a crash. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <ThemeProvider>
      <ErrorBoundaryContent retry={retry} />
    </ThemeProvider>
  );
}

function ErrorBoundaryContent({ retry }: { retry: () => Promise<void> }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <ErrorState
        title={i18n.isInitialized ? i18n.t('states.errorTitle') : 'Something went wrong'}
        body={i18n.isInitialized ? i18n.t('states.errorBody') : undefined}
        actionLabel={i18n.isInitialized ? i18n.t('common.retry') : 'Try again'}
        onAction={() => void retry()}
      />
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
