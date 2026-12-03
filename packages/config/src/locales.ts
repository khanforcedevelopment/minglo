import type { SupportedLocale } from '@minglo/types';

export interface LocaleDefinition {
  code: SupportedLocale;
  name: string;
  nativeName: string;
  rtl: boolean;
}

/** Supported languages. Add a locale here plus a translation file in the mobile app. */
export const supportedLocales: readonly LocaleDefinition[] = [
  { code: 'en', name: 'English', nativeName: 'English', rtl: false },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', rtl: true },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', rtl: true },
  { code: 'es', name: 'Spanish', nativeName: 'Español', rtl: false },
  { code: 'fr', name: 'French', nativeName: 'Français', rtl: false },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', rtl: false },
];

export const defaultLocale: SupportedLocale = 'en';

export function isRtlLocale(code: string): boolean {
  return supportedLocales.some((l) => l.code === code && l.rtl);
}
