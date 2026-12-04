import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { api } from './api';
import { useMessagingEnabled } from './messaging';
import { useSession } from '@/stores/session';

/**
 * The EAS project id that Expo push tokens are issued for. Push stays off until
 * the owner creates the EAS project and FCM/APNs credentials (see OWNER_TODO).
 */
export function easProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
}

let handlerSet = false;
let registeredToken: string | null = null;

/** Stops pushes to this device; call before signing out. */
export async function unregisterPush(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  if (token) await api.messaging.removePushToken(token).catch(() => undefined);
}

/** Where a notification tap should land. Payloads never contain message text. */
export function routeForNotification(data: Record<string, unknown>): string | null {
  const conversationId = typeof data.conversationId === 'string' ? data.conversationId : null;
  const callId = typeof data.callId === 'string' ? data.callId : null;
  switch (data.type) {
    case 'message':
    case 'conversation':
      return conversationId ? `/chat/${conversationId}` : '/(tabs)/messages';
    case 'match':
      return '/matches';
    case 'message_request':
      return '/connections';
    case 'call':
      return callId ? `/call/${callId}` : '/calls';
    case 'missed_call':
      return '/calls';
    default:
      return null;
  }
}

/** Registers this device for push once signed in with messaging on, and handles taps. */
export function usePushRegistration() {
  const enabled = useMessagingEnabled();
  const userId = useSession((s) => s.user?.id ?? null);

  useEffect(() => {
    const projectId = easProjectId();
    if (!enabled || !userId || !projectId || !Device.isDevice) return;
    if (!handlerSet) {
      handlerSet = true;
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
    }
    let cancelled = false;
    void (async () => {
      try {
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('messages', {
            name: 'Messages',
            importance: AndroidImportance.HIGH,
          });
        }
        const current = await Notifications.getPermissionsAsync();
        const status = current.granted
          ? current
          : current.canAskAgain
            ? await Notifications.requestPermissionsAsync()
            : current;
        if (!status.granted || cancelled) return;
        const token = await Notifications.getExpoPushTokenAsync({ projectId });
        if (cancelled) return;
        await api.messaging.registerPushToken({
          token: token.data,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
        });
        registeredToken = token.data;
      } catch {
        // Push is optional: chats still sync over the socket and on open.
      }
    })();
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const target = routeForNotification(
        (response.notification.request.content.data ?? {}) as Record<string, unknown>,
      );
      if (target) router.push(target as never);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [enabled, userId]);
}
