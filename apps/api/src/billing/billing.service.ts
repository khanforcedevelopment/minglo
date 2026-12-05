import { Inject, Injectable } from '@nestjs/common';
import type { TierLimits } from '@minglo/config';
import { type Pool, withTransaction } from '@minglo/database';
import type { Logger } from '@minglo/observability';
import type {
  Membership,
  MembershipPeriod,
  MembershipProduct,
  MembershipSubscription,
  MembershipTier,
  PaidTier,
  SubscriptionStatus,
} from '@minglo/types';
import { type RevenueCatEvent, revenueCatWebhookSchema } from '@minglo/validation';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { CoinsService } from '../coins/coins.service';
import { AppError, Errors } from '../common/app-error';
import { LOGGER, PG_POOL } from '../infra/tokens';
import { MatchSettingsService } from '../match/settings.service';
import { FeaturesService } from '../profiles/features.service';
import { BILLING_PROVIDER, type BillingProvider, type RcSubscription } from './revenuecat';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANK: Record<MembershipTier, number> = { free: 0, plus: 1, gold: 2, vip: 3 };
const ENTITLED: SubscriptionStatus[] = ['active', 'trial', 'billing_issue', 'paused'];

/** Events that (re)start or extend a paid period. */
const GRANTING = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'UNCANCELLATION',
  'SUBSCRIPTION_EXTENDED',
  'TEMPORARY_ENTITLEMENT_GRANT',
  'REFUND_REVERSED',
  'NON_RENEWING_PURCHASE',
]);
const STATE_EVENTS = new Set([
  ...GRANTING,
  'CANCELLATION',
  'EXPIRATION',
  'BILLING_ISSUE',
  'SUBSCRIPTION_PAUSED',
]);

interface SubRow {
  id: string;
  user_id: string;
  store: string;
  environment: 'sandbox' | 'production';
  product_id: string;
  tier: PaidTier;
  period: MembershipPeriod | null;
  original_transaction_id: string;
  latest_transaction_id: string | null;
  status: SubscriptionStatus;
  period_type: string | null;
  will_renew: boolean;
  purchased_at: Date;
  expires_at: Date | null;
  grace_ends_at: Date | null;
  cancelled_at: Date | null;
  refunded_at: Date | null;
  last_event_at: Date;
}

type SubState = Omit<SubRow, 'id'>;

interface BillingSettings {
  acceptSandbox: boolean;
  graceHours: number;
  exclusiveFeatures: Record<string, MembershipTier>;
}

export type EventOutcome = 'applied' | 'ignored' | 'duplicate';

const ms = (v: number | null | undefined) => (typeof v === 'number' ? new Date(v) : null);
const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b);

/**
 * Memberships: verified RevenueCat events and lookups become store
 * subscriptions, and each subscription keeps exactly one membership grant in
 * step with it. Tier checks elsewhere only read `membership_grants`.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly features: FeaturesService,
    private readonly tiers: MatchSettingsService,
    private readonly coins: CoinsService,
  ) {}

  /* ------------------------------- reading -------------------------------- */

  async membership(userId: string): Promise<Membership> {
    const [grant, subs, settings, matchSettings, subsOn, promoOn] = await Promise.all([
      this.pool.query<{
        tier: PaidTier;
        source: 'purchase' | 'admin' | 'promo';
        ends_at: Date | null;
        will_renew: boolean | null;
      }>(
        `SELECT g.tier, g.source, g.ends_at, s.will_renew
           FROM membership_grants g
           LEFT JOIN store_subscriptions s ON s.id = g.subscription_id
          WHERE g.user_id = $1 AND g.revoked_at IS NULL AND g.starts_at <= now()
            AND (g.ends_at IS NULL OR g.ends_at > now())
          ORDER BY CASE g.tier WHEN 'vip' THEN 3 WHEN 'gold' THEN 2 ELSE 1 END DESC,
                   g.ends_at DESC NULLS FIRST
          LIMIT 1`,
        [userId],
      ),
      this.pool.query<SubRow>(
        `SELECT * FROM store_subscriptions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 10`,
        [userId],
      ),
      this.settings(),
      this.tiers.settings(),
      this.features.enabled('payments.subscriptions'),
      this.features.enabled('payments.promoCodes'),
    ]);
    const g = grant.rows[0];
    const tier: MembershipTier = g?.tier ?? 'free';
    const l: TierLimits = matchSettings.tiers[tier];
    return {
      tier,
      source: g?.source ?? 'free',
      expiresAt: g?.ends_at?.toISOString() ?? null,
      willRenew: g?.will_renew ?? null,
      subscriptions: subs.rows.map(toSubscription),
      limits: {
        dailyLikes: l.dailyLikes,
        dailySuperLikes: l.dailySuperLikes,
        monthlyBoosts: l.monthlyBoosts,
        canRewind: l.canRewind,
        canSeeWhoLikedYou: l.canSeeWhoLikedYou,
        advancedFilters: l.advancedFilters,
        adFree: l.adFree,
        priorityDiscovery: l.priorityDiscovery,
        advancedPrivacy: l.advancedPrivacy,
        profileCustomization: l.profileCustomization,
      },
      exclusiveFeatures: Object.entries(settings.exclusiveFeatures)
        .filter(([, min]) => RANK[tier] >= RANK[min])
        .map(([key]) => key)
        .sort(),
      purchases: { available: subsOn && this.provider.canVerify, promoCodes: promoOn },
    };
  }

  async products(): Promise<MembershipProduct[]> {
    const { rows } = await this.pool.query<{
      product_id: string;
      store: MembershipProduct['store'];
      tier: PaidTier;
      period: MembershipPeriod;
      trial_days: number;
    }>(
      `SELECT product_id, store, tier, period, trial_days FROM membership_products
        WHERE is_active ORDER BY sort_order, product_id`,
    );
    return rows.map((r) => ({
      productId: r.product_id,
      store: r.store,
      tier: r.tier,
      period: r.period,
      trialDays: r.trial_days,
    }));
  }

  /* ------------------------------ restore/sync ----------------------------- */

  /**
   * Re-reads this person's purchases from RevenueCat (after a purchase or a
   * restore). The app only asks; the answer comes from the store's records.
   */
  async sync(userId: string): Promise<Membership> {
    await this.features.require('payments.subscriptions');
    if (!this.provider.canVerify) throw Errors.notConfigured('Purchases');
    await this.reconcile(userId);
    return this.membership(userId);
  }

  async reconcile(userId: string): Promise<void> {
    let subs: RcSubscription[];
    try {
      subs = await this.provider.subscriptions(userId);
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'billing: subscriber lookup failed');
      throw new AppError(502, 'BILLING_PROVIDER_ERROR', 'We could not reach the store. Try again.');
    }
    const settings = await this.settings();
    const now = new Date();
    await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `billing:${userId}`,
      ]);
      for (const s of subs) {
        if (s.sandbox && !settings.acceptSandbox) continue;
        const product = await this.product(tx, s.productId, null);
        if (!product) continue;
        const end = later(s.expiresAt, s.graceEndsAt);
        const status: SubscriptionStatus = s.refundedAt
          ? 'refunded'
          : end && end <= now
            ? 'expired'
            : s.billingIssueAt
              ? 'billing_issue'
              : s.periodType === 'trial'
                ? 'trial'
                : 'active';
        const store = s.store.toLowerCase();
        const { rows } = await tx.query<SubRow>(
          `SELECT * FROM store_subscriptions
            WHERE user_id = $1 AND store = $2 AND product_id = $3
            ORDER BY purchased_at DESC LIMIT 1 FOR UPDATE`,
          [userId, store, s.productId],
        );
        const cur = rows[0];
        const state: SubState = {
          user_id: userId,
          store,
          environment: s.sandbox ? 'sandbox' : 'production',
          product_id: s.productId,
          tier: product.tier,
          period: product.period,
          original_transaction_id:
            cur?.original_transaction_id ??
            `rc:${s.productId}:${(s.originalPurchasedAt ?? s.purchasedAt).toISOString()}`,
          latest_transaction_id: s.transactionId ?? cur?.latest_transaction_id ?? null,
          status,
          period_type: s.periodType?.toUpperCase() ?? null,
          will_renew: !s.unsubscribedAt && status !== 'refunded' && status !== 'expired',
          purchased_at: s.purchasedAt,
          expires_at: s.expiresAt,
          grace_ends_at: s.graceEndsAt,
          cancelled_at: s.unsubscribedAt,
          refunded_at: s.refundedAt,
          last_event_at: cur && cur.last_event_at > now ? cur.last_event_at : now,
        };
        const saved = await this.save(tx, state);
        await this.syncGrant(tx, saved, settings);
      }
    });
  }

  /* ------------------------------ promo codes ------------------------------ */

  async redeem(userId: string, code: string): Promise<Membership> {
    await this.features.require('payments.promoCodes');
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tier: PaidTier;
        days: number;
        max_redemptions: number | null;
        redeemed_count: number;
        new_members_only: boolean;
      }>(
        `SELECT id, tier, days, max_redemptions, redeemed_count, new_members_only
           FROM membership_offers
          WHERE code = $1 AND is_active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
          FOR UPDATE`,
        [code],
      );
      const offer = rows[0];
      if (!offer) throw new AppError(404, 'PROMO_INVALID', 'That code is not valid.');
      const used = await tx.query(
        'SELECT 1 FROM membership_offer_redemptions WHERE offer_id = $1 AND user_id = $2',
        [offer.id, userId],
      );
      if (used.rowCount) throw Errors.conflict('PROMO_ALREADY_USED', 'You already used this code.');
      if (offer.max_redemptions !== null && offer.redeemed_count >= offer.max_redemptions) {
        throw new AppError(410, 'PROMO_EXHAUSTED', 'This code has been fully used.');
      }
      if (offer.new_members_only) {
        const paid = await tx.query(
          `SELECT 1 FROM membership_grants WHERE user_id = $1 AND source IN ('purchase', 'promo') LIMIT 1`,
          [userId],
        );
        if (paid.rowCount) {
          throw Errors.forbidden('PROMO_NOT_ELIGIBLE', 'This code is for new members only.');
        }
      }
      const grant = await tx.query<{ id: string }>(
        `INSERT INTO membership_grants (user_id, tier, source, ends_at, offer_id)
         VALUES ($1, $2, 'promo', now() + make_interval(days => $3), $4) RETURNING id`,
        [userId, offer.tier, offer.days, offer.id],
      );
      await tx.query(
        `INSERT INTO membership_offer_redemptions (offer_id, user_id, grant_id) VALUES ($1, $2, $3)`,
        [offer.id, userId, grant.rows[0]!.id],
      );
      await tx.query(
        'UPDATE membership_offers SET redeemed_count = redeemed_count + 1 WHERE id = $1',
        [offer.id],
      );
      await insertOutboxEvent(tx, {
        aggregateType: 'user',
        aggregateId: userId,
        eventType: 'billing.membership_changed',
        payload: { userId, reason: 'promo', tier: offer.tier },
      });
    });
    return this.membership(userId);
  }

  /* -------------------------------- webhook -------------------------------- */

  async webhook(headers: Record<string, unknown>, rawBody: Buffer, body: unknown) {
    if (!this.provider.webhookConfigured) throw Errors.notConfigured('Billing webhooks');
    if (!this.provider.verifyWebhook(headers, rawBody)) {
      throw new AppError(401, 'WEBHOOK_UNAUTHORIZED', 'Webhook authorization failed.');
    }
    const parsed = revenueCatWebhookSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, 'WEBHOOK_INVALID', 'The webhook body is not a RevenueCat event.');
    }
    const outcome = await this.applyEvent(parsed.data.event);
    return { received: true, outcome };
  }

  /**
   * Applies one RevenueCat event exactly once (keyed by its id). A failure is
   * recorded and rethrown so RevenueCat retries the delivery.
   */
  async applyEvent(event: RevenueCatEvent): Promise<EventOutcome> {
    const eventAt = ms(event.event_timestamp_ms) ?? new Date();
    // Subscriber attributes can carry an email or phone number; they are not kept.
    const { subscriber_attributes: _attrs, ...payload } = event as Record<string, unknown>;
    const inserted = await this.pool.query(
      `INSERT INTO billing_events (id, type, app_user_id, environment, store, product_id, price_usd, event_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [
        event.id,
        event.type,
        event.app_user_id ?? null,
        event.environment ?? null,
        event.store ?? null,
        event.product_id ?? null,
        event.price ?? null,
        eventAt,
        JSON.stringify(payload),
      ],
    );
    if (!inserted.rowCount) {
      const prev = await this.pool.query<{ outcome: string | null }>(
        'SELECT outcome FROM billing_events WHERE id = $1',
        [event.id],
      );
      const o = prev.rows[0]?.outcome;
      if (o === 'applied' || o === 'ignored') return 'duplicate';
    }
    try {
      const result = await this.process(event, eventAt);
      await this.pool.query(
        `UPDATE billing_events SET processed_at = now(), outcome = $2, note = $3, user_id = $4
          WHERE id = $1`,
        [event.id, result.outcome, result.note ?? null, result.userId ?? null],
      );
      if (result.outcome === 'applied' && result.userId && this.provider.canVerify) {
        // Double-check with RevenueCat's own record; the webhook already applied.
        await this.reconcile(result.userId).catch(() => undefined);
      }
      return result.outcome;
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      await this.pool.query(
        `UPDATE billing_events SET processed_at = now(), outcome = 'error', note = $2 WHERE id = $1`,
        [event.id, message],
      );
      this.logger.error(
        { eventId: event.id, type: event.type, err: message },
        'billing: event failed',
      );
      throw err;
    }
  }

  private async process(
    e: RevenueCatEvent,
    eventAt: Date,
  ): Promise<{ outcome: 'applied' | 'ignored'; note?: string; userId?: string }> {
    if (e.type === 'TEST') return { outcome: 'ignored', note: 'test event' };
    if (e.type === 'TRANSFER') return this.transfer(e);
    if (e.product_id && (await this.coins.isCoinProduct(e.product_id))) return this.coinEvent(e);
    if (!STATE_EVENTS.has(e.type)) return { outcome: 'ignored', note: 'event type not used' };

    const userId = await this.userFor([
      e.app_user_id,
      e.original_app_user_id,
      ...(e.aliases ?? []),
    ]);
    if (!userId) return { outcome: 'ignored', note: 'no matching Minglo account' };
    const settings = await this.settings();
    const environment = e.environment === 'SANDBOX' ? 'sandbox' : 'production';
    if (environment === 'sandbox' && !settings.acceptSandbox) {
      return { outcome: 'ignored', note: 'sandbox purchases are off', userId };
    }
    const originalTx = e.original_transaction_id ?? e.transaction_id;
    if (!originalTx) return { outcome: 'ignored', note: 'no transaction id', userId };
    const store = (e.store ?? 'unknown').toLowerCase();

    return withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `billing:${userId}`,
      ]);
      const { rows } = await tx.query<SubRow>(
        `SELECT * FROM store_subscriptions WHERE store = $1 AND original_transaction_id = $2 FOR UPDATE`,
        [store, originalTx],
      );
      const cur = rows[0];
      if (cur && cur.last_event_at > eventAt) {
        return { outcome: 'ignored' as const, note: 'older than the current state', userId };
      }
      const productId = e.product_id ?? cur?.product_id;
      const product = productId
        ? await this.product(tx, productId, e.entitlement_ids ?? null)
        : null;
      if (!productId || !product) {
        return { outcome: 'ignored' as const, note: 'product is not a membership', userId };
      }

      const base: SubState = {
        user_id: userId,
        store,
        environment,
        product_id: productId,
        tier: product.tier,
        period: product.period,
        original_transaction_id: originalTx,
        latest_transaction_id: e.transaction_id ?? cur?.latest_transaction_id ?? null,
        status: cur?.status ?? 'active',
        period_type: e.period_type ?? cur?.period_type ?? null,
        will_renew: cur?.will_renew ?? true,
        purchased_at: ms(e.purchased_at_ms) ?? cur?.purchased_at ?? eventAt,
        expires_at: ms(e.expiration_at_ms) ?? cur?.expires_at ?? null,
        grace_ends_at: cur?.grace_ends_at ?? null,
        cancelled_at: cur?.cancelled_at ?? null,
        refunded_at: cur?.refunded_at ?? null,
        last_event_at: eventAt,
      };
      let next: SubState;
      if (GRANTING.has(e.type)) {
        next = {
          ...base,
          status: e.period_type === 'TRIAL' ? 'trial' : 'active',
          will_renew: e.type !== 'NON_RENEWING_PURCHASE',
          grace_ends_at: null,
          cancelled_at: null,
          refunded_at: e.type === 'REFUND_REVERSED' ? null : base.refunded_at,
        };
      } else if (e.type === 'CANCELLATION') {
        next =
          e.cancel_reason === 'CUSTOMER_SUPPORT'
            ? { ...base, status: 'refunded', will_renew: false, refunded_at: eventAt }
            : { ...base, will_renew: false, cancelled_at: eventAt };
      } else if (e.type === 'EXPIRATION') {
        next = { ...base, status: 'expired', will_renew: false };
      } else if (e.type === 'BILLING_ISSUE') {
        next = {
          ...base,
          status: 'billing_issue',
          grace_ends_at: ms(e.grace_period_expiration_at_ms),
        };
      } else {
        next = { ...base, status: 'paused' };
      }

      const saved = await this.save(tx, next);
      await this.syncGrant(tx, saved, settings);
      if (
        (e.type === 'INITIAL_PURCHASE' || e.type === 'RENEWAL') &&
        environment === 'production' &&
        typeof e.price === 'number' &&
        e.price > 0
      ) {
        await tx.query(
          `UPDATE membership_products SET last_price_usd = round($2::numeric, 2), last_price_at = now()
            WHERE product_id = $1`,
          [productId, e.price],
        );
      }
      await insertOutboxEvent(tx, {
        aggregateType: 'user',
        aggregateId: userId,
        eventType: 'billing.membership_changed',
        payload: { userId, reason: e.type, tier: saved.tier, status: saved.status },
      });
      return { outcome: 'applied' as const, userId };
    });
  }

  /** Coin packages are consumables: a purchase credits coins once, a refund takes them back. */
  private async coinEvent(
    e: RevenueCatEvent,
  ): Promise<{ outcome: 'applied' | 'ignored'; note?: string; userId?: string }> {
    const userId = await this.userFor([
      e.app_user_id,
      e.original_app_user_id,
      ...(e.aliases ?? []),
    ]);
    const transactionId = e.transaction_id ?? e.original_transaction_id;
    if (!userId) return { outcome: 'ignored', note: 'no matching Minglo account' };
    if (!transactionId) return { outcome: 'ignored', note: 'no transaction id', userId };
    const store = (e.store ?? 'unknown').toLowerCase();
    if (e.type === 'NON_RENEWING_PURCHASE' || e.type === 'INITIAL_PURCHASE') {
      const result = await this.coins.creditPurchase({
        userId,
        productId: e.product_id!,
        transactionId,
        store,
        sandbox: e.environment === 'SANDBOX',
        purchasedAt: ms(e.purchased_at_ms) ?? new Date(),
        priceUsd: typeof e.price === 'number' ? e.price : null,
        source: 'webhook',
      });
      return result === 'credited'
        ? { outcome: 'applied', userId }
        : { outcome: 'ignored', note: `coins ${result}`, userId };
    }
    if (e.type === 'CANCELLATION' && e.cancel_reason === 'CUSTOMER_SUPPORT') {
      const result = await this.coins.refundPurchase({ store, transactionId });
      return result === 'refunded'
        ? { outcome: 'applied', userId }
        : { outcome: 'ignored', note: `coin refund ${result}`, userId };
    }
    return { outcome: 'ignored', note: 'coin event not used', userId };
  }

  /** RevenueCat moved purchases from one app user to another. */
  private async transfer(
    e: RevenueCatEvent,
  ): Promise<{ outcome: 'applied' | 'ignored'; note?: string; userId?: string }> {
    const to = await this.userFor(e.transferred_to ?? []);
    const from = (e.transferred_from ?? []).filter((id) => UUID.test(id) && id !== to);
    if (!to) return { outcome: 'ignored', note: 'no matching Minglo account' };
    if (from.length === 0) return { outcome: 'ignored', note: 'nothing to move', userId: to };
    await withTransaction(this.pool, async (tx) => {
      const moved = await tx.query<{ id: string }>(
        'UPDATE store_subscriptions SET user_id = $1 WHERE user_id = ANY($2::uuid[]) RETURNING id',
        [to, from],
      );
      const ids = moved.rows.map((r) => r.id);
      await tx.query(
        'UPDATE membership_grants SET user_id = $1 WHERE subscription_id = ANY($2::uuid[])',
        [to, ids],
      );
      for (const userId of [to, ...from]) {
        await insertOutboxEvent(tx, {
          aggregateType: 'user',
          aggregateId: userId,
          eventType: 'billing.membership_changed',
          payload: { userId, reason: 'TRANSFER' },
        });
      }
    });
    return { outcome: 'applied', userId: to };
  }

  /* -------------------------------- helpers -------------------------------- */

  private async userFor(ids: (string | null | undefined)[]): Promise<string | null> {
    const candidates = [...new Set(ids.filter((id): id is string => !!id && UUID.test(id)))];
    if (candidates.length === 0) return null;
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
        ORDER BY array_position($1::uuid[], id) LIMIT 1`,
      [candidates],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Store product to tier. Exact id first; then the Google Play subscription id
   * before `:base-plan`; then the RevenueCat entitlement ids (`plus`, `gold`, `vip`).
   */
  private async product(
    db: Queryable,
    productId: string,
    entitlements: string[] | null,
  ): Promise<{ tier: PaidTier; period: MembershipPeriod | null } | null> {
    const { rows } = await db.query<{ tier: PaidTier; period: MembershipPeriod; exact: boolean }>(
      `SELECT tier, period, product_id = $1 AS exact FROM membership_products
        WHERE product_id = $1 OR split_part(product_id, ':', 1) = split_part($1, ':', 1)
        ORDER BY (product_id = $1) DESC LIMIT 1`,
      [productId],
    );
    const r = rows[0];
    if (r) return { tier: r.tier, period: r.exact ? r.period : null };
    const tiers = (entitlements ?? [])
      .map((e) => e.toLowerCase())
      .filter((e): e is PaidTier => e === 'plus' || e === 'gold' || e === 'vip')
      .sort((a, b) => RANK[b] - RANK[a]);
    return tiers[0] ? { tier: tiers[0], period: null } : null;
  }

  private async save(tx: Queryable, s: SubState): Promise<SubRow> {
    const { rows } = await tx.query<SubRow>(
      `INSERT INTO store_subscriptions
         (user_id, store, environment, product_id, tier, period, original_transaction_id,
          latest_transaction_id, status, period_type, will_renew, purchased_at, expires_at,
          grace_ends_at, cancelled_at, refunded_at, last_event_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       ON CONFLICT (store, original_transaction_id) DO UPDATE SET
         user_id = EXCLUDED.user_id, environment = EXCLUDED.environment,
         product_id = EXCLUDED.product_id, tier = EXCLUDED.tier, period = EXCLUDED.period,
         latest_transaction_id = EXCLUDED.latest_transaction_id, status = EXCLUDED.status,
         period_type = EXCLUDED.period_type, will_renew = EXCLUDED.will_renew,
         purchased_at = EXCLUDED.purchased_at, expires_at = EXCLUDED.expires_at,
         grace_ends_at = EXCLUDED.grace_ends_at, cancelled_at = EXCLUDED.cancelled_at,
         refunded_at = EXCLUDED.refunded_at, last_event_at = EXCLUDED.last_event_at
       RETURNING *`,
      [
        s.user_id,
        s.store,
        s.environment,
        s.product_id,
        s.tier,
        s.period,
        s.original_transaction_id,
        s.latest_transaction_id,
        s.status,
        s.period_type,
        s.will_renew,
        s.purchased_at,
        s.expires_at,
        s.grace_ends_at,
        s.cancelled_at,
        s.refunded_at,
        s.last_event_at,
      ],
    );
    return rows[0]!;
  }

  /** Keeps the subscription's one membership grant in step with its state. */
  private async syncGrant(tx: Queryable, s: SubRow, settings: BillingSettings): Promise<void> {
    let end = later(s.expires_at, s.grace_ends_at);
    if (end && settings.graceHours > 0) end = new Date(end.getTime() + settings.graceHours * 3.6e6);
    const entitled = ENTITLED.includes(s.status) && (!end || end > s.purchased_at);
    if (entitled) {
      await tx.query(
        `INSERT INTO membership_grants (user_id, tier, source, starts_at, ends_at, subscription_id)
         VALUES ($1, $2, 'purchase', $3, $4, $5)
         ON CONFLICT (subscription_id) DO UPDATE SET
           user_id = EXCLUDED.user_id, tier = EXCLUDED.tier, starts_at = EXCLUDED.starts_at,
           ends_at = EXCLUDED.ends_at, revoked_at = NULL`,
        [s.user_id, s.tier, s.purchased_at, end, s.id],
      );
    } else {
      await tx.query(
        `UPDATE membership_grants SET revoked_at = coalesce(revoked_at, now())
          WHERE subscription_id = $1`,
        [s.id],
      );
    }
  }

  private async settings(): Promise<BillingSettings> {
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings
        WHERE key IN ('billing.acceptSandbox', 'billing.graceHours', 'membership.exclusiveFeatures')`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const graceHours = s.get('billing.graceHours');
    const features: Record<string, MembershipTier> = {};
    const raw = s.get('membership.exclusiveFeatures');
    if (raw && typeof raw === 'object') {
      for (const [key, tier] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof tier === 'string' && tier in RANK && /^[a-zA-Z0-9_.-]{1,60}$/.test(key)) {
          features[key] = tier as MembershipTier;
        }
      }
    }
    return {
      acceptSandbox: s.get('billing.acceptSandbox') !== false,
      graceHours:
        typeof graceHours === 'number' && graceHours >= 0 ? Math.min(graceHours, 24 * 30) : 0,
      exclusiveFeatures: features,
    };
  }
}

function toSubscription(r: SubRow): MembershipSubscription {
  return {
    id: r.id,
    store: r.store,
    productId: r.product_id,
    tier: r.tier,
    period: r.period,
    status: r.status,
    willRenew: r.will_renew,
    expiresAt: r.expires_at?.toISOString() ?? null,
    sandbox: r.environment === 'sandbox',
  };
}
