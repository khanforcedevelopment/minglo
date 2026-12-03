import * as Haptics from 'expo-haptics';
import { usePreferences } from '@/stores/preferences';

function enabled(): boolean {
  return usePreferences.getState().hapticsEnabled;
}

export const haptics = {
  tap: () => {
    if (enabled())
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  },
  press: () => {
    if (enabled())
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  },
  selection: () => {
    if (enabled()) void Haptics.selectionAsync().catch(() => undefined);
  },
  success: () => {
    if (enabled())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => undefined,
      );
  },
  warning: () => {
    if (enabled())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(
        () => undefined,
      );
  },
};
