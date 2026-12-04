import type { MembershipProduct } from '@minglo/types';
import { manageUrl, matchPackages, optionFor } from '@/lib/billingCatalog';

const products: MembershipProduct[] = [
  {
    productId: 'minglo_gold_monthly',
    store: 'app_store',
    tier: 'gold',
    period: 'monthly',
    trialDays: 0,
  },
  {
    productId: 'minglo_gold_annual',
    store: 'app_store',
    tier: 'gold',
    period: 'annual',
    trialDays: 7,
  },
  {
    productId: 'minglo_vip:monthly',
    store: 'play_store',
    tier: 'vip',
    period: 'monthly',
    trialDays: 0,
  },
];
const pkg = (identifier: string, priceString: string, intro: number | null = null) => ({
  product: { identifier, priceString, introPrice: intro === null ? null : { price: intro } },
});

describe('membership catalog', () => {
  it('only offers store packages the server knows, sorted by period', () => {
    const options = matchPackages(
      [
        pkg('minglo_gold_annual', 'Rs 9,999'),
        pkg('something_else', '$1'),
        pkg('minglo_gold_monthly', 'Rs 1,299', 0),
        pkg('minglo_vip:monthly', 'Rs 2,499'),
      ],
      products,
    );
    expect(options.map((o) => o.productId)).toEqual([
      'minglo_gold_monthly',
      'minglo_vip:monthly',
      'minglo_gold_annual',
    ]);
    // Prices are the store's own localized strings.
    expect(optionFor(options, 'gold', 'monthly')).toMatchObject({
      price: 'Rs 1,299',
      freeTrial: true,
    });
    expect(optionFor(options, 'gold', 'annual')).toMatchObject({ freeTrial: true });
    expect(optionFor(options, 'vip', 'monthly')?.freeTrial).toBe(false);
    expect(optionFor(options, 'plus', 'monthly')).toBeUndefined();
  });

  it('offers nothing when the server lists no products', () => {
    expect(matchPackages([pkg('minglo_gold_monthly', '$9.99')], [])).toEqual([]);
  });

  it('links to the right store to manage a subscription', () => {
    expect(manageUrl('ios')).toContain('apps.apple.com');
    expect(manageUrl('android')).toContain('play.google.com');
  });
});
