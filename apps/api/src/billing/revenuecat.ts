import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ApiEnv } from '@minglo/config';

/**
 * RevenueCat validates App Store and Google Play receipts. Minglo trusts only
 * (a) webhooks that carry the configured secret and (b) answers from the
 * RevenueCat REST API called with the secret key. Nothing the app sends about
 * its own purchases is trusted.
 */

export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER');

/** One subscription as the REST API reports it (v1 `subscriber.subscriptions[product]`). */
export interface RcSubscription {
  productId: string;
  store: string;
  sandbox: boolean;
  periodType: string | null;
  purchasedAt: Date;
  originalPurchasedAt: Date | null;
  expiresAt: Date | null;
  graceEndsAt: Date | null;
  unsubscribedAt: Date | null;
  billingIssueAt: Date | null;
  refundedAt: Date | null;
  transactionId: string | null;
}

/** One consumable purchase (v1 `subscriber.non_subscriptions[product][]`). */
export interface RcPurchase {
  productId: string;
  transactionId: string;
  store: string;
  sandbox: boolean;
  purchasedAt: Date;
}

export interface BillingProvider {
  readonly name: string;
  /** Whether the server can look up a subscriber (needed for restore and sync). */
  readonly canVerify: boolean;
  /** The webhook is accepted only when a secret is configured. */
  readonly webhookConfigured: boolean;
  verifyWebhook(headers: Record<string, unknown>, rawBody: Buffer, now?: number): boolean;
  subscriptions(appUserId: string): Promise<RcSubscription[]>;
  /** One-time purchases such as coin packages. */
  purchases(appUserId: string): Promise<RcPurchase[]>;
}

const SIGNATURE_TOLERANCE_SECONDS = 300;

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function header(headers: Record<string, unknown>, name: string): string | null {
  const v = headers[name.toLowerCase()];
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return null;
}

/**
 * Checks the Authorization header (exact value, or `Bearer <value>`) and, when a
 * signing secret is set, the `X-RevenueCat-Webhook-Signature` HMAC over
 * `<t>.<raw body>`. Every configured check must pass.
 */
export function verifyRevenueCatWebhook(
  config: { auth?: string; signingSecret?: string },
  headers: Record<string, unknown>,
  rawBody: Buffer,
  now = Date.now(),
): boolean {
  if (!config.auth && !config.signingSecret) return false;
  if (config.auth) {
    const got = header(headers, 'authorization');
    if (!got) return false;
    const value = got.startsWith('Bearer ') ? got.slice(7) : got;
    if (!safeEqual(value, config.auth) && !safeEqual(got, config.auth)) return false;
  }
  if (config.signingSecret) {
    const sig = header(headers, 'x-revenuecat-webhook-signature');
    if (!sig) return false;
    const parts = new Map(
      sig.split(',').map((p) => {
        const i = p.indexOf('=');
        return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
      }),
    );
    const t = parts.get('t');
    const v1 = parts.get('v1');
    if (!t || !v1 || !/^\d+$/.test(t)) return false;
    if (Math.abs(now / 1000 - Number(t)) > SIGNATURE_TOLERANCE_SECONDS) return false;
    const expected = createHmac('sha256', config.signingSecret)
      .update(`${t}.`)
      .update(rawBody)
      .digest('hex');
    if (!safeEqual(v1.toLowerCase(), expected)) return false;
  }
  return true;
}

const date = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Reads the v1 subscriber response defensively; unknown shapes give an empty list. */
export function parseSubscriber(body: unknown): RcSubscription[] {
  const subs = (body as { subscriber?: { subscriptions?: Record<string, unknown> } })?.subscriber
    ?.subscriptions;
  if (!subs || typeof subs !== 'object') return [];
  const out: RcSubscription[] = [];
  for (const [productId, raw] of Object.entries(subs)) {
    const s = raw as Record<string, unknown>;
    const purchasedAt = date(s.purchase_date);
    if (!purchasedAt) continue;
    out.push({
      productId,
      store: typeof s.store === 'string' ? s.store : 'unknown',
      sandbox: s.is_sandbox === true,
      periodType: typeof s.period_type === 'string' ? s.period_type : null,
      purchasedAt,
      originalPurchasedAt: date(s.original_purchase_date),
      expiresAt: date(s.expires_date),
      graceEndsAt: date(s.grace_period_expires_date),
      unsubscribedAt: date(s.unsubscribe_detected_at),
      billingIssueAt: date(s.billing_issues_detected_at),
      refundedAt: date(s.refunded_at),
      transactionId: typeof s.store_transaction_id === 'string' ? s.store_transaction_id : null,
    });
  }
  return out;
}

/** Reads `non_subscriptions` defensively; entries without an id or date are skipped. */
export function parseNonSubscriptions(body: unknown): RcPurchase[] {
  const all = (body as { subscriber?: { non_subscriptions?: Record<string, unknown> } })?.subscriber
    ?.non_subscriptions;
  if (!all || typeof all !== 'object') return [];
  const out: RcPurchase[] = [];
  for (const [productId, list] of Object.entries(all)) {
    if (!Array.isArray(list)) continue;
    for (const raw of list as Record<string, unknown>[]) {
      const purchasedAt = date(raw?.purchase_date);
      const id =
        typeof raw?.store_transaction_id === 'string'
          ? raw.store_transaction_id
          : typeof raw?.id === 'string'
            ? raw.id
            : null;
      if (!purchasedAt || !id) continue;
      out.push({
        productId,
        transactionId: id,
        store: typeof raw.store === 'string' ? raw.store : 'unknown',
        sandbox: raw.is_sandbox === true,
        purchasedAt,
      });
    }
  }
  return out;
}

export function createBillingProvider(
  env: Pick<
    ApiEnv,
    | 'REVENUECAT_WEBHOOK_AUTH'
    | 'REVENUECAT_WEBHOOK_SIGNING_SECRET'
    | 'REVENUECAT_SECRET_API_KEY'
    | 'REVENUECAT_API_URL'
  >,
  fetchImpl: typeof fetch = fetch,
): BillingProvider {
  const secret = env.REVENUECAT_SECRET_API_KEY;
  const lookup = async (appUserId: string): Promise<unknown> => {
    if (!secret) throw new Error('REVENUECAT_SECRET_API_KEY is not set');
    const url = `${env.REVENUECAT_API_URL.replace(/\/$/, '')}/v1/subscribers/${encodeURIComponent(appUserId)}`;
    const res = await fetchImpl(url, {
      headers: { authorization: `Bearer ${secret}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`RevenueCat subscriber lookup failed (${res.status})`);
    return res.json();
  };
  const config = {
    auth: env.REVENUECAT_WEBHOOK_AUTH,
    signingSecret: env.REVENUECAT_WEBHOOK_SIGNING_SECRET,
  };
  return {
    name: 'revenuecat',
    canVerify: Boolean(secret),
    webhookConfigured: Boolean(config.auth || config.signingSecret),
    verifyWebhook: (headers, rawBody, now) =>
      verifyRevenueCatWebhook(config, headers, rawBody, now),
    async subscriptions(appUserId) {
      return parseSubscriber(await lookup(appUserId));
    },
    async purchases(appUserId) {
      return parseNonSubscriptions(await lookup(appUserId));
    },
  };
}
