import type { CoinWallet, Membership } from '@minglo/types';
import { Platform } from 'react-native';
import Purchases, {
  type PurchasesPackage,
  type PurchasesStoreProduct,
} from 'react-native-purchases';
import { useSession } from '@/stores/session';
import { api } from './api';

/** Public RevenueCat SDK key for this platform; empty means purchases stay unavailable. */
export function storeKey(): string | null {
  const key =
    Platform.OS === 'ios'
      ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
      : Platform.OS === 'android'
        ? process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY
        : undefined;
  return key ? key : null;
}

let configured = false;
let currentUser: string | null = null;

/** Configures the store SDK for the signed-in person (their Minglo id is the app user id). */
export async function ensurePurchases(userId: string): Promise<boolean> {
  const key = storeKey();
  if (!key) return false;
  if (!configured) {
    Purchases.configure({ apiKey: key, appUserID: userId });
    configured = true;
  } else if (currentUser !== userId) {
    await Purchases.logIn(userId);
  }
  currentUser = userId;
  return true;
}

// Purchases belong to the account, so the SDK forgets the person on sign-out.
useSession.subscribe((s) => {
  if (s.status === 'signedOut' && configured && currentUser) {
    currentUser = null;
    void Purchases.logOut().catch(() => undefined);
  }
});

export async function storePackages(userId: string): Promise<PurchasesPackage[]> {
  if (!(await ensurePurchases(userId))) return [];
  const offerings = await Purchases.getOfferings();
  const all = Object.values(offerings.all).flatMap((o) => o.availablePackages);
  const seen = new Set<string>();
  return all.filter((p) => {
    if (seen.has(p.product.identifier)) return false;
    seen.add(p.product.identifier);
    return true;
  });
}

function isCancel(err: unknown): boolean {
  const e = err as { userCancelled?: boolean | null; code?: string };
  return (
    e?.userCancelled === true || e?.code === Purchases.PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR
  );
}

/**
 * Buys through the store, then asks the server to check the purchase with
 * RevenueCat. Returns null when the person cancelled.
 */
export async function buy(userId: string, pkg: PurchasesPackage): Promise<Membership | null> {
  await ensurePurchases(userId);
  try {
    await Purchases.purchasePackage(pkg);
  } catch (err) {
    if (isCancel(err)) return null;
    throw err;
  }
  return api.billing.sync();
}

/** Restores store purchases on this device, then the server re-checks them. */
export async function restore(userId: string): Promise<Membership> {
  await ensurePurchases(userId);
  await Purchases.restorePurchases();
  return api.billing.sync();
}

/** Coin packages as the store sells them (localized prices), by product id. */
export async function coinProducts(
  userId: string,
  productIds: string[],
): Promise<Map<string, PurchasesStoreProduct>> {
  if (productIds.length === 0 || !(await ensurePurchases(userId))) return new Map();
  const products = await Purchases.getProducts(
    productIds,
    Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION,
  );
  return new Map(products.map((p) => [p.identifier, p]));
}

/**
 * Buys a coin package, then asks the server to credit it after checking with
 * RevenueCat. The app never adds coins itself. Returns null when cancelled.
 */
export async function buyCoins(
  userId: string,
  product: PurchasesStoreProduct,
): Promise<CoinWallet | null> {
  await ensurePurchases(userId);
  try {
    await Purchases.purchaseStoreProduct(product);
  } catch (err) {
    if (isCancel(err)) return null;
    throw err;
  }
  return api.coins.sync();
}
