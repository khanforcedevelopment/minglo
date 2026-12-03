import { brand } from '@minglo/config';

/**
 * Download configuration. Only links that genuinely exist are configured;
 * empty values render a disabled "Coming soon" state instead of a fake link.
 */
export const site = {
  name: brand.appName,
  tagline: brand.tagline,
  version: process.env.NEXT_PUBLIC_APP_VERSION ?? '0.1.0',
  apkUrl: process.env.NEXT_PUBLIC_ANDROID_APK_URL || null,
  apkSha256: process.env.NEXT_PUBLIC_ANDROID_APK_SHA256 || null,
  playUrl: process.env.NEXT_PUBLIC_PLAY_STORE_URL || null,
  appStoreUrl: process.env.NEXT_PUBLIC_APP_STORE_URL || null,
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || brand.support.email,
  deepLink: 'minglo://',
};

export function primaryDownloadUrl(): string | null {
  return site.playUrl ?? site.apkUrl ?? site.appStoreUrl;
}
