/* eslint-disable import/no-named-as-default-member -- i18next's default export is the configured instance */
import { defaultLocale, isRtlLocale, supportedLocales } from '@minglo/config';
import type { SupportedLocale } from '@minglo/types';
import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { I18nManager } from 'react-native';
import ar from './locales/ar';
import en from './locales/en';
import es from './locales/es';
import fr from './locales/fr';
import pt from './locales/pt';
import ur from './locales/ur';

export const resources = {
  en: { translation: en },
  ar: { translation: ar },
  ur: { translation: ur },
  es: { translation: es },
  fr: { translation: fr },
  pt: { translation: pt },
} as const;

const supported = new Set<string>(supportedLocales.map((l) => l.code));

export function detectDeviceLocale(): SupportedLocale {
  for (const locale of getLocales()) {
    if (locale.languageCode && supported.has(locale.languageCode)) {
      return locale.languageCode as SupportedLocale;
    }
  }
  return defaultLocale;
}

export function initI18n(locale: SupportedLocale | null): typeof i18n {
  const lng = locale ?? detectDeviceLocale();
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init({
      resources,
      lng,
      fallbackLng: defaultLocale,
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  } else if (i18n.language !== lng) {
    void i18n.changeLanguage(lng);
  }
  return i18n;
}

/**
 * Applies the locale. RTL direction changes need an app restart on native,
 * so this returns true when a restart is required.
 */
export function applyLocale(locale: SupportedLocale): boolean {
  void i18n.changeLanguage(locale);
  const shouldBeRtl = isRtlLocale(locale);
  I18nManager.allowRTL(true);
  if (I18nManager.isRTL !== shouldBeRtl) {
    I18nManager.forceRTL(shouldBeRtl);
    return true;
  }
  return false;
}

export default i18n;

/** The active app language as a supported locale code (sent to the API for messages). */
export function i18nLocale(): SupportedLocale {
  const lng = (i18n.language ?? 'en').slice(0, 2);
  return (Object.keys(resources).includes(lng) ? lng : 'en') as SupportedLocale;
}
