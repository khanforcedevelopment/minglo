/** Ad placement rules, kept pure so they can be tested without the ads SDK. */

/**
 * Screens that never show ads: calls, reporting and safety, verification,
 * account security, payments and settings. Prefix match on the route path.
 */
export const NO_AD_ROUTES = [
  '/call',
  '/calls',
  '/verify',
  '/blocked',
  '/security',
  '/privacy',
  '/settings',
  '/notification-settings',
  '/subscription',
  '/wallet',
  '/live',
  '/(auth)',
  '/welcome',
  '/sign',
];

export function routeAllowsAds(pathname: string): boolean {
  return !NO_AD_ROUTES.some((p) => pathname.startsWith(p));
}

export interface InterstitialState {
  actions: number;
  shownThisSession: number;
  lastShownAt: number | null;
  sessionStartedAt: number;
}

export interface InterstitialRules {
  available: boolean;
  minSeconds: number;
  perSession: number;
  afterActions: number;
}

/**
 * An interstitial may show only at a natural break: enough actions since the
 * last one, enough time since the last one (and since the app opened), under
 * the per-session cap, on a screen that allows ads, and never while something
 * important (a call, a report, a safety screen) holds the ad guard.
 */
export function shouldShowInterstitial(
  s: InterstitialState,
  rules: InterstitialRules,
  ctx: { pathname: string; guarded: boolean; now: number },
): boolean {
  if (!rules.available || ctx.guarded || !routeAllowsAds(ctx.pathname)) return false;
  if (s.shownThisSession >= rules.perSession) return false;
  if (s.actions < rules.afterActions) return false;
  const since = s.lastShownAt ?? s.sessionStartedAt;
  return ctx.now - since >= rules.minSeconds * 1000;
}

/** Positions (0-based, in the merged list) where a native ad goes: after every `every` items. */
export function withAdSlots<T>(
  items: T[],
  every: number,
  enabled: boolean,
): (T | { ad: number })[] {
  if (!enabled || every < 4) return items;
  const out: (T | { ad: number })[] = [];
  let n = 0;
  items.forEach((item, i) => {
    out.push(item);
    if ((i + 1) % every === 0 && i < items.length - 1) out.push({ ad: n++ });
  });
  return out;
}

export function isAdSlot<T>(x: T | { ad: number }): x is { ad: number } {
  return typeof x === 'object' && x !== null && 'ad' in x && Object.keys(x).length === 1;
}
