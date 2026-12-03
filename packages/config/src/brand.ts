/**
 * Default brand configuration. Every value here is a *default*: at runtime the
 * admin-managed `app_settings` table overrides branding, pricing and limits.
 */
export const brand = {
  appName: 'Minglo',
  tagline: 'Meet. Match. Mingle.',
  androidPackage: 'com.minglo.app',
  iosBundleId: 'com.minglo.app',
  category: 'Dating, Friendship and Social Discovery',
  minimumUserAge: 18,
  products: {
    match: 'Minglo Match',
    discover: 'Minglo Discover',
    live: 'Minglo Live',
    coins: 'Minglo Coins',
  },
  memberships: {
    free: 'Minglo Free',
    plus: 'Minglo Plus',
    gold: 'Minglo Gold',
    vip: 'Minglo VIP',
  },
  domains: {
    landing: 'minglo.com',
    admin: 'admin.minglo.com',
    api: 'api.minglo.com',
    realtime: 'realtime.minglo.com',
    media: 'media.minglo.com',
  },
  support: {
    email: 'support@minglo.example',
  },
} as const;

export type BrandConfig = typeof brand;
