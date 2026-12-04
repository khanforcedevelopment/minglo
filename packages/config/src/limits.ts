import type { MembershipTier } from '@minglo/types';

/** Default per-tier limits. Overridable via `app_settings` (key: `limits.tiers`). */
export interface TierLimits {
  dailyLikes: number | 'unlimited';
  dailySuperLikes: number;
  monthlyBoosts: number;
  canRewind: boolean;
  canSeeWhoLikedYou: boolean;
  advancedFilters: boolean;
  adFree: boolean;
  priorityDiscovery: boolean;
  /** Discover message requests per UTC day. */
  dailyMessageRequests: number;
  /** See every profile visitor (free shows the latest few). */
  canSeeAllVisitors: boolean;
  /** Incognito mode: only people you liked or messaged can find you. */
  advancedPrivacy: boolean;
  /** Profile customization (VIP; the feature itself is behind `membership.profileCustomization`). */
  profileCustomization: boolean;
}

export const defaultTierLimits: Record<MembershipTier, TierLimits> = {
  free: {
    dailyLikes: 50,
    dailySuperLikes: 1,
    monthlyBoosts: 0,
    canRewind: false,
    canSeeWhoLikedYou: false,
    advancedFilters: false,
    adFree: false,
    priorityDiscovery: false,
    dailyMessageRequests: 10,
    canSeeAllVisitors: false,
    advancedPrivacy: false,
    profileCustomization: false,
  },
  plus: {
    dailyLikes: 'unlimited',
    dailySuperLikes: 1,
    monthlyBoosts: 0,
    canRewind: true,
    canSeeWhoLikedYou: false,
    advancedFilters: true,
    adFree: true,
    priorityDiscovery: false,
    dailyMessageRequests: 25,
    canSeeAllVisitors: true,
    advancedPrivacy: false,
    profileCustomization: false,
  },
  gold: {
    dailyLikes: 'unlimited',
    dailySuperLikes: 5,
    monthlyBoosts: 1,
    canRewind: true,
    canSeeWhoLikedYou: true,
    advancedFilters: true,
    adFree: true,
    priorityDiscovery: false,
    dailyMessageRequests: 40,
    canSeeAllVisitors: true,
    advancedPrivacy: false,
    profileCustomization: false,
  },
  vip: {
    dailyLikes: 'unlimited',
    dailySuperLikes: 10,
    monthlyBoosts: 4,
    canRewind: true,
    canSeeWhoLikedYou: true,
    advancedFilters: true,
    adFree: true,
    priorityDiscovery: true,
    dailyMessageRequests: 60,
    canSeeAllVisitors: true,
    advancedPrivacy: true,
    profileCustomization: true,
  },
};

export const defaultMessagingLimits = {
  dailyMessageRequests: 10,
  maxMessageLength: 2000,
} as const;
