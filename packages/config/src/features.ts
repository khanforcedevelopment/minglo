import type { FeatureFlag } from '@minglo/types';

/**
 * Default feature flags. Incomplete, expensive or compliance-sensitive features
 * default to OFF and are enabled per environment/region by administrators.
 */
export const defaultFeatureFlags = {
  'auth.email': { enabled: false, description: 'Email registration (Phase 2)' },
  'auth.phone': { enabled: false, description: 'Phone registration with OTP (Phase 2)' },
  'auth.google': { enabled: false, description: 'Google Sign-In (Phase 2)' },
  'auth.apple': { enabled: false, description: 'Apple Sign-In (Phase 2)' },
  'match.enabled': { enabled: false, description: 'Minglo Match swipe experience (Phase 4)' },
  'discover.enabled': { enabled: false, description: 'Minglo Discover grid (Phase 5)' },
  'social.feed': { enabled: false, description: 'Social feed (Phase 6)' },
  'messaging.enabled': { enabled: false, description: 'Private messaging (Phase 7)' },
  'calls.audio': {
    enabled: false,
    description: 'Audio calls (Phase 8, requires compliance review)',
  },
  'calls.video': {
    enabled: false,
    description: 'Video calls (Phase 8, requires compliance review)',
  },
  'live.enabled': {
    enabled: false,
    description: 'Minglo Live (Phase 9, requires moderation review)',
  },
  'live.battles': { enabled: false, description: 'Host battles (optional)' },
  'payments.subscriptions': {
    enabled: false,
    description: 'Memberships via RevenueCat (Phase 10)',
  },
  'payments.coins': { enabled: false, description: 'Minglo Coins purchases (Phase 11)' },
  'ads.enabled': { enabled: false, description: 'AdMob advertising (Phase 12)' },
  'rewards.dailyCheckIn': { enabled: false, description: 'Daily check-in rewards (optional)' },
  'creator.cashout': {
    enabled: false,
    description: 'Creator cash withdrawals — must stay disabled until legal/KYC/tax approval',
  },
} as const satisfies Record<string, Omit<FeatureFlag, 'key' | 'allowedCountries'>>;

export type FeatureFlagKey = keyof typeof defaultFeatureFlags;

export const featureFlagKeys = Object.keys(defaultFeatureFlags) as FeatureFlagKey[];
