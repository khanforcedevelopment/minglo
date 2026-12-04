import type { MembershipPeriod, MembershipProduct, PaidTier } from '@minglo/types';

/** The parts of a store package the paywall needs (react-native-purchases shape). */
export interface StorePackageLike {
  product: { identifier: string; priceString: string; introPrice?: { price: number } | null };
}

export interface StoreOption<P extends StorePackageLike = StorePackageLike> {
  tier: PaidTier;
  period: MembershipPeriod;
  productId: string;
  price: string;
  freeTrial: boolean;
  pkg: P;
}

export const PERIODS: MembershipPeriod[] = ['monthly', 'quarterly', 'annual'];

/**
 * Pairs store packages with the products the server knows. A package the
 * server does not list is never offered, so the app cannot sell something the
 * server would not honour. Prices are always the store's localized strings.
 */
export function matchPackages<P extends StorePackageLike>(
  packages: P[],
  products: MembershipProduct[],
): StoreOption<P>[] {
  const byId = new Map(products.map((p) => [p.productId, p]));
  const out: StoreOption<P>[] = [];
  for (const pkg of packages) {
    const product = byId.get(pkg.product.identifier);
    if (!product) continue;
    out.push({
      tier: product.tier,
      period: product.period,
      productId: product.productId,
      price: pkg.product.priceString,
      freeTrial: product.trialDays > 0 || pkg.product.introPrice?.price === 0,
      pkg,
    });
  }
  return out.sort((a, b) => PERIODS.indexOf(a.period) - PERIODS.indexOf(b.period));
}

export function optionFor<P extends StorePackageLike>(
  options: StoreOption<P>[],
  tier: PaidTier,
  period: MembershipPeriod,
): StoreOption<P> | undefined {
  return options.find((o) => o.tier === tier && o.period === period);
}

/** Store page where people cancel or change a subscription. */
export function manageUrl(os: string): string {
  return os === 'ios'
    ? 'https://apps.apple.com/account/subscriptions'
    : 'https://play.google.com/store/account/subscriptions';
}
