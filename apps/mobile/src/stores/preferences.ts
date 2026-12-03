import type { SupportedLocale } from '@minglo/types';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { secureStorage } from './secureStorage';

export type ThemePreference = 'system' | 'light' | 'dark';

interface PreferencesState {
  theme: ThemePreference;
  locale: SupportedLocale | null;
  hapticsEnabled: boolean;
  onboardingComplete: boolean;
  hydrated: boolean;
  setTheme: (theme: ThemePreference) => void;
  setLocale: (locale: SupportedLocale) => void;
  setHapticsEnabled: (enabled: boolean) => void;
  completeOnboarding: () => void;
  resetOnboarding: () => void;
}

export const usePreferences = create<PreferencesState>()(
  persist(
    (set) => ({
      theme: 'system',
      locale: null,
      hapticsEnabled: true,
      onboardingComplete: false,
      hydrated: false,
      setTheme: (theme) => set({ theme }),
      setLocale: (locale) => set({ locale }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
      completeOnboarding: () => set({ onboardingComplete: true }),
      resetOnboarding: () => set({ onboardingComplete: false }),
    }),
    {
      name: 'minglo.preferences',
      storage: createJSONStorage(() => secureStorage),
      partialize: ({ theme, locale, hapticsEnabled, onboardingComplete }) => ({
        theme,
        locale,
        hapticsEnabled,
        onboardingComplete,
      }),
      onRehydrateStorage: () => () => {
        usePreferences.setState({ hydrated: true });
      },
    },
  ),
);
