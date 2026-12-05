import { Inject, Injectable } from '@nestjs/common';
import { type Pool, type PoolClient, withTransaction } from '@minglo/database';
import type { Logger } from '@minglo/observability';
import type {
  CoinLedgerEntry,
  CoinLedgerKind,
  CoinLedgerPage,
  CoinPackage,
  CoinWallet,
  Gift,
  GiftPage,
  GiftTransaction,
  LiveGiftEvent,
  SendGiftResult,
} from '@minglo/types';
import type {
  CoinHistoryQuery,
  CoinSpendInput,
  GiftHistoryQuery,
  SendGiftInput,
} from '@minglo/validation';
import type { Redis } from 'ioredis';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { BILLING_PROVIDER, type BillingProvider } from '../billing/revenuecat';
import { AppError, Errors } from '../common/app-error';
import { LOGGER, PG_POOL, REDIS } from '../infra/tokens';
import { frame, liveRoom } from '../live/sql';
import { userChannel } from '../messaging/sql';
import { FeaturesService } from '../profiles/features.service';

const SPEND_KINDS: CoinLedgerKind[] = ['gift', 'boost', 'super_like', 'customization', 'feature'];
const NEW_ACCOUNT_DAYS = 7;

interface CoinSettings {
  prices: { boost: number; superLike: number };
  dailySpendLimit: number;
  newAccountDailySpendLimit: number;
  giftsPerMinute: number;
  refundsToFreeze: number;
  acceptSandbox: boolean;
}

interface GiftRow {
  id: string;
  gift_id: string;
  gift_name: string;
  gift_coins: number;
  animation: string;
  tier: Gift['tier'];
  coins: number;
  context: GiftTransaction['context'];
  context_id: string | null;
  sender_id: string;
  sender_name: string | null;
  recipient_id: string;
  recipient_name: string | null;
  created_at: Date;
}

const GIFT_SELECT = `
  SELECT t.id, t.gift_id, g.name AS gift_name, g.coins AS gift_coins, g.animation, g.tier,
         t.coins, t.context, t.context_id, t.sender_id, sp.display_name AS sender_name,
         t.recipient_id, rp.display_name AS recipient_name, t.created_at
    FROM gift_transactions t
    JOIN gift_catalog g ON g.id = t.gift_id
    LEFT JOIN profiles sp ON sp.user_id = t.sender_id
    LEFT JOIN profiles rp ON rp.user_id = t.recipient_id`;

export type PurchaseOutcome = 'credited' | 'duplicate' | 'not_coins';

/** Turns the ledger function's SQLSTATEs into API errors. */
function coinError(err: unknown): never {
  const code = (err as { code?: string }).code;
  if (code === 'MC001') {
    throw Errors.conflict('INSUFFICIENT_COINS', 'You do not have enough coins.');
  }
  if (code === 'MC002') {
    throw Errors.forbidden('WALLET_FROZEN', 'Your wallet is under review. Contact support.');
  }
  if (code === 'MC003') {
    throw Errors.conflict(
      'IDEMPOTENCY_KEY_REUSED',
      'This request was already used for something else.',
    );
  }
  throw err;
}

/**
 * Minglo Coins. Every balance change goes through `apply_coin_delta` (one
 * locked wallet row, one immutable ledger row, idempotency key, no negative
 * balance). Nothing here lets a member move coins to another member or out of
 * the app: gifts cost the sender coins and give the recipient a gift only.
 */
@Injectable()
export class CoinsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
    private readonly features: FeaturesService,
  ) {}

  /* -------------------------------- wallet -------------------------------- */

  async wallet(userId: string): Promise<CoinWallet> {
    const [w, credits, settings, coinsOn, giftsOn] = await Promise.all([
      this.pool.query<{ balance: string; frozen_at: Date | null }>(
        'SELECT balance, frozen_at FROM coin_wallets WHERE user_id = $1',
        [userId],
      ),
      this.pool.query<{ remaining: number }>(
        `SELECT remaining FROM consumable_credits WHERE user_id = $1 AND kind = 'super_like'`,
        [userId],
      ),
      this.settings(),
      this.features.enabled('payments.coins'),
      this.features.enabled('coins.gifts'),
    ]);
    return {
      balance: Number(w.rows[0]?.balance ?? 0),
      frozen: Boolean(w.rows[0]?.frozen_at),
      superLikeCredits: credits.rows[0]?.remaining ?? 0,
      prices: settings.prices,
      purchases: { available: coinsOn && this.provider.canVerify },
      gifts: { available: coinsOn && giftsOn },
    };
  }

  async packages(): Promise<CoinPackage[]> {
    const { rows } = await this.pool.query<{
      id: string;
      product_id: string;
      coins: number;
      bonus_coins: number;
    }>(
      `SELECT id, product_id, coins, bonus_coins FROM coin_packages
        WHERE is_active ORDER BY sort_order, coins`,
    );
    return rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      coins: r.coins,
      bonusCoins: r.bonus_coins,
    }));
  }

  async history(userId: string, q: CoinHistoryQuery): Promise<CoinLedgerPage> {
    const kinds =
      q.kind === 'purchases'
        ? ['purchase', 'purchase_refund']
        : q.kind === 'spending'
          ? SPEND_KINDS
          : null;
    const { rows } = await this.pool.query<{
      id: string;
      delta: string;
      balance_after: string;
      kind: CoinLedgerKind;
      reference_type: string;
      reference_id: string;
      created_at: Date;
    }>(
      `SELECT id, delta, balance_after, kind, reference_type, reference_id, created_at
         FROM coin_ledger
        WHERE user_id = $1 AND ($2::text[] IS NULL OR kind = ANY($2::text[]))
          AND ($3::bigint IS NULL OR id < $3::bigint)
        ORDER BY id DESC LIMIT $4`,
      [userId, kinds, q.cursor ?? null, q.limit + 1],
    );
    const page = rows.slice(0, q.limit);
    const items: CoinLedgerEntry[] = page.map((r) => ({
      id: String(r.id),
      delta: Number(r.delta),
      balanceAfter: Number(r.balance_after),
      kind: r.kind,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      createdAt: r.created_at.toISOString(),
    }));
    return {
      items,
      nextCursor: rows.length > q.limit ? (items[items.length - 1]?.id ?? null) : null,
    };
  }

  /* ------------------------------ purchases ------------------------------- */

  /**
   * Credits a verified store purchase of a coin package once per store
   * transaction. Called from the RevenueCat webhook and from sync.
   */
  async creditPurchase(p: {
    userId: string;
    productId: string;
    transactionId: string;
    store: string;
    sandbox: boolean;
    purchasedAt: Date;
    priceUsd: number | null;
    source: 'webhook' | 'sync';
  }): Promise<PurchaseOutcome> {
    const pkg = await this.packageFor(this.pool, p.productId);
    if (!pkg) return 'not_coins';
    const settings = await this.settings();
    if (p.sandbox && !settings.acceptSandbox) return 'not_coins';
    const store = p.store.toLowerCase();
    return withTransaction(this.pool, async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO coin_purchases (user_id, package_id, store, environment, transaction_id, coins,
                                     price_usd, purchased_at, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (store, transaction_id) DO NOTHING RETURNING id`,
        [
          p.userId,
          pkg.id,
          store,
          p.sandbox ? 'sandbox' : 'production',
          p.transactionId,
          pkg.coins + pkg.bonus_coins,
          p.priceUsd,
          p.purchasedAt,
          p.source,
        ],
      );
      const id = inserted.rows[0]?.id;
      if (!id) return 'duplicate' as const;
      await tx.query('SELECT * FROM apply_coin_delta($1, $2, $3, $4, $5, $6, $7)', [
        p.userId,
        pkg.coins + pkg.bonus_coins,
        'purchase',
        'coin_purchase',
        id,
        `purchase:${store}:${p.transactionId}`,
        pkg.id,
      ]);
      if (!p.sandbox && p.priceUsd && p.priceUsd > 0) {
        await tx.query(
          `UPDATE coin_packages SET last_price_usd = round($2::numeric, 2) WHERE id = $1`,
          [pkg.id, p.priceUsd],
        );
      }
      await insertOutboxEvent(tx, {
        aggregateType: 'user',
        aggregateId: p.userId,
        eventType: 'coins.purchased',
        payload: { userId: p.userId, purchaseId: id, coins: pkg.coins + pkg.bonus_coins },
      });
      return 'credited' as const;
    });
  }

  /**
   * Takes refunded coins back once. Coins already spent cannot go below zero,
   * so the shortfall is recorded, the wallet is frozen and a fraud flag opened.
   */
  async refundPurchase(p: {
    store: string;
    transactionId: string;
  }): Promise<'refunded' | 'duplicate' | 'unknown'> {
    const store = p.store.toLowerCase();
    const settings = await this.settings();
    return withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        user_id: string;
        coins: number;
        status: string;
      }>(
        `SELECT id, user_id, coins, status FROM coin_purchases
          WHERE store = $1 AND transaction_id = $2 FOR UPDATE`,
        [store, p.transactionId],
      );
      const purchase = rows[0];
      if (!purchase) return 'unknown' as const;
      if (purchase.status === 'refunded') return 'duplicate' as const;
      await tx.query('INSERT INTO coin_wallets (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [
        purchase.user_id,
      ]);
      const w = await tx.query<{ balance: string }>(
        'SELECT balance FROM coin_wallets WHERE user_id = $1 FOR UPDATE',
        [purchase.user_id],
      );
      const balance = Number(w.rows[0]?.balance ?? 0);
      const take = Math.min(balance, purchase.coins);
      const shortfall = purchase.coins - take;
      if (take > 0) {
        await tx.query('SELECT * FROM apply_coin_delta($1, $2, $3, $4, $5, $6, $7)', [
          purchase.user_id,
          -take,
          'purchase_refund',
          'coin_purchase',
          purchase.id,
          `refund:${store}:${p.transactionId}`,
          shortfall > 0 ? `shortfall ${shortfall}` : null,
        ]);
      }
      await tx.query(
        `UPDATE coin_purchases SET status = 'refunded', refunded_at = now(), refund_shortfall = $2
          WHERE id = $1`,
        [purchase.id, shortfall],
      );
      const recent = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM coin_purchases
          WHERE user_id = $1 AND status = 'refunded' AND refunded_at > now() - interval '30 days'`,
        [purchase.user_id],
      );
      const refunds = Number(recent.rows[0]?.n ?? 0);
      if (shortfall > 0) {
        await this.flag(tx, purchase.user_id, 'refund_after_spend', {
          purchaseId: purchase.id,
          shortfall,
        });
      }
      if (refunds >= settings.refundsToFreeze) {
        await this.flag(tx, purchase.user_id, 'refund_abuse', { refunds });
      }
      if (shortfall > 0 || refunds >= settings.refundsToFreeze) {
        await tx.query(
          `UPDATE coin_wallets SET frozen_at = coalesce(frozen_at, now()),
                  frozen_reason = coalesce(frozen_reason, $2)
            WHERE user_id = $1`,
          [purchase.user_id, shortfall > 0 ? 'refund_after_spend' : 'refund_abuse'],
        );
      }
      return 'refunded' as const;
    });
  }

  /** Credits coin purchases RevenueCat knows about that never reached the webhook. */
  async sync(userId: string): Promise<CoinWallet> {
    await this.features.require('payments.coins');
    if (!this.provider.canVerify) throw Errors.notConfigured('Coin purchases');
    let purchases;
    try {
      purchases = await this.provider.purchases(userId);
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'coins: purchase lookup failed');
      throw new AppError(502, 'BILLING_PROVIDER_ERROR', 'We could not reach the store. Try again.');
    }
    for (const p of purchases) {
      await this.creditPurchase({
        userId,
        productId: p.productId,
        transactionId: p.transactionId,
        store: p.store,
        sandbox: p.sandbox,
        purchasedAt: p.purchasedAt,
        priceUsd: null,
        source: 'sync',
      });
    }
    return this.wallet(userId);
  }

  /* -------------------------------- spending ------------------------------- */

  async buyBoost(userId: string, input: Pick<CoinSpendInput, 'idempotencyKey'>) {
    await this.features.require('payments.coins');
    await this.features.require('match.enabled');
    const settings = await this.settings();
    const minutes = await this.boostMinutes();
    await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`boost:${userId}`]);
      const active = await tx.query(
        'SELECT 1 FROM profile_boosts WHERE user_id = $1 AND ends_at > now() LIMIT 1',
        [userId],
      );
      const already = await tx.query(
        'SELECT 1 FROM coin_ledger WHERE user_id = $1 AND idempotency_key = $2',
        [userId, `boost:${input.idempotencyKey}`],
      );
      if (active.rowCount && !already.rowCount) {
        throw Errors.conflict('BOOST_ACTIVE', 'Your boost is already running.');
      }
      const ledger = await this.spend(tx, userId, settings, {
        amount: settings.prices.boost,
        kind: 'boost',
        refType: 'profile_boost',
        refId: userId,
        key: `boost:${input.idempotencyKey}`,
      });
      if (!ledger.replayed) {
        await tx.query(
          `INSERT INTO profile_boosts (user_id, ends_at, source)
           VALUES ($1, now() + make_interval(mins => $2), 'purchase')`,
          [userId, minutes],
        );
      }
    });
    return this.wallet(userId);
  }

  async buySuperLikes(userId: string, input: CoinSpendInput) {
    await this.features.require('payments.coins');
    await this.features.require('match.enabled');
    const settings = await this.settings();
    await withTransaction(this.pool, async (tx) => {
      const ledger = await this.spend(tx, userId, settings, {
        amount: settings.prices.superLike * input.quantity,
        kind: 'super_like',
        refType: 'super_like_credits',
        refId: String(input.quantity),
        key: `super_like:${input.idempotencyKey}`,
      });
      if (!ledger.replayed) {
        await tx.query(
          `INSERT INTO consumable_credits (user_id, kind, remaining) VALUES ($1, 'super_like', $2)
           ON CONFLICT (user_id, kind) DO UPDATE
             SET remaining = consumable_credits.remaining + EXCLUDED.remaining, updated_at = now()`,
          [userId, input.quantity],
        );
      }
    });
    return this.wallet(userId);
  }

  /* --------------------------------- gifts --------------------------------- */

  async catalog(): Promise<Gift[]> {
    const { rows } = await this.pool.query<{
      id: string;
      name: string;
      coins: number;
      animation: string;
      tier: Gift['tier'];
    }>(
      `SELECT id, name, coins, animation, tier FROM gift_catalog
        WHERE is_active ORDER BY sort_order, coins, id`,
    );
    return rows;
  }

  async sendGift(senderId: string, input: SendGiftInput): Promise<SendGiftResult> {
    await this.features.require('payments.coins');
    await this.features.require('coins.gifts');
    if (input.recipientId === senderId) {
      throw Errors.validation({ recipientId: 'You cannot send a gift to yourself' });
    }
    const settings = await this.settings();
    const { rows: giftRows } = await this.pool.query<{ coins: number; animation: string }>(
      'SELECT coins, animation FROM gift_catalog WHERE id = $1 AND is_active',
      [input.giftId],
    );
    const gift = giftRows[0];
    if (!gift) throw new AppError(404, 'GIFT_NOT_FOUND', 'This gift is not available.');

    const existing = await this.giftByKey(senderId, input.idempotencyKey);
    if (existing) {
      return { gift: existing, balance: (await this.wallet(senderId)).balance };
    }

    const recent = await this.pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM gift_transactions
        WHERE sender_id = $1 AND created_at > now() - interval '1 minute'`,
      [senderId],
    );
    if (Number(recent.rows[0]?.n ?? 0) >= settings.giftsPerMinute) {
      await this.flag(this.pool, senderId, 'velocity', { giftsPerMinute: settings.giftsPerMinute });
      throw Errors.tooMany('GIFT_RATE_LIMITED', 'You are sending gifts too quickly.', 60);
    }

    await this.checkRecipient(senderId, input);

    const id = await withTransaction(this.pool, async (tx) => {
      const ledger = await this.spend(tx, senderId, settings, {
        amount: gift.coins,
        kind: 'gift',
        refType: 'gift',
        refId: input.giftId,
        key: `gift:${input.idempotencyKey}`,
      });
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO gift_transactions (sender_id, recipient_id, gift_id, coins, context, context_id,
                                        ledger_id, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (sender_id, idempotency_key) DO NOTHING RETURNING id`,
        [
          senderId,
          input.recipientId,
          input.giftId,
          gift.coins,
          input.context,
          input.context === 'profile' ? null : (input.contextId ?? null),
          ledger.ledgerId,
          input.idempotencyKey,
        ],
      );
      const giftId = inserted.rows[0]?.id;
      if (giftId) {
        await insertOutboxEvent(tx, {
          aggregateType: 'gift',
          aggregateId: giftId,
          eventType: 'gift.sent',
          payload: {
            giftTransactionId: giftId,
            senderId,
            recipientId: input.recipientId,
            giftId: input.giftId,
            context: input.context,
          },
        });
      }
      return giftId ?? null;
    });

    const sent = id
      ? await this.giftById(id)
      : await this.giftByKey(senderId, input.idempotencyKey);
    if (!sent) throw new Error('gift transaction missing after insert');
    if (id) await this.announce(sent);
    return { gift: sent, balance: (await this.wallet(senderId)).balance };
  }

  async giftHistory(userId: string, q: GiftHistoryQuery): Promise<GiftPage> {
    const cursor = decodeCursor(q.cursor);
    const column = q.direction === 'sent' ? 't.sender_id' : 't.recipient_id';
    const { rows } = await this.pool.query<GiftRow>(
      `${GIFT_SELECT}
        WHERE ${column} = $1
          AND ($2::timestamptz IS NULL OR (t.created_at, t.id) < ($2::timestamptz, $3::uuid))
        ORDER BY t.created_at DESC, t.id DESC LIMIT $4`,
      [userId, cursor?.t ?? null, cursor?.id ?? null, q.limit + 1],
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map(toGift),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(JSON.stringify({ t: last.created_at.toISOString(), id: last.id })).toString(
              'base64url',
            )
          : null,
    };
  }

  /* -------------------------------- helpers -------------------------------- */

  private async checkRecipient(senderId: string, input: SendGiftInput): Promise<void> {
    const unavailable = () =>
      new AppError(404, 'RECIPIENT_UNAVAILABLE', 'You cannot send a gift to this person.');
    const { rows } = await this.pool.query<{ ok: boolean }>(
      `SELECT (u.status = 'active' AND u.deleted_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM user_blocks b
                                WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                                   OR (b.blocker_id = u.id AND b.blocked_id = $1))) AS ok
         FROM users u WHERE u.id = $2`,
      [senderId, input.recipientId],
    );
    if (!rows[0]?.ok) throw unavailable();
    if (input.context === 'chat') {
      const member = await this.pool.query(
        `SELECT 1 FROM conversation_members
          WHERE conversation_id = $1 AND user_id = $2 AND peer_id = $3`,
        [input.contextId, senderId, input.recipientId],
      );
      if (!member.rowCount) throw unavailable();
    } else if (input.context === 'live') {
      const live = await this.pool.query(
        `SELECT 1 FROM live_streams s
           JOIN live_participants me ON me.stream_id = s.id AND me.user_id = $2 AND NOT me.removed
           JOIN live_participants them ON them.stream_id = s.id AND them.user_id = $3
                                       AND them.role IN ('host', 'guest')
          WHERE s.id = $1 AND s.status = 'live'`,
        [input.contextId, senderId, input.recipientId],
      );
      if (!live.rowCount) throw unavailable();
    } else {
      const profile = await this.pool.query(
        'SELECT 1 FROM profiles WHERE user_id = $1 AND NOT is_paused',
        [input.recipientId],
      );
      if (!profile.rowCount) throw unavailable();
    }
  }

  /** Debits coins after the daily spending limits; the wallet function does the rest. */
  private async spend(
    tx: PoolClient,
    userId: string,
    settings: CoinSettings,
    s: { amount: number; kind: CoinLedgerKind; refType: string; refId: string; key: string },
  ): Promise<{ ledgerId: string; balance: number; replayed: boolean }> {
    const { rows } = await tx.query<{ spent: string; new_account: boolean }>(
      `SELECT coalesce((SELECT -sum(delta) FROM coin_ledger
                         WHERE user_id = $1 AND delta < 0 AND kind = ANY($2::text[])
                           AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0) AS spent,
              (SELECT created_at > now() - make_interval(days => $3) FROM users WHERE id = $1) AS new_account`,
      [userId, SPEND_KINDS, NEW_ACCOUNT_DAYS],
    );
    const replay = await tx.query(
      'SELECT 1 FROM coin_ledger WHERE user_id = $1 AND idempotency_key = $2',
      [userId, s.key],
    );
    const limit = rows[0]?.new_account
      ? settings.newAccountDailySpendLimit
      : settings.dailySpendLimit;
    const wallet = await tx.query<{ balance: string }>(
      'SELECT balance FROM coin_wallets WHERE user_id = $1',
      [userId],
    );
    if (!replay.rowCount && Number(wallet.rows[0]?.balance ?? 0) < s.amount) {
      throw Errors.conflict('INSUFFICIENT_COINS', 'You do not have enough coins.');
    }
    if (!replay.rowCount && Number(rows[0]?.spent ?? 0) + s.amount > limit) {
      throw Errors.tooMany('COIN_SPEND_LIMIT', 'You reached today’s coin spending limit.');
    }
    try {
      const res = await tx.query<{ ledger_id: string; balance: string; replayed: boolean }>(
        'SELECT * FROM apply_coin_delta($1, $2, $3, $4, $5, $6, NULL)',
        [userId, -s.amount, s.kind, s.refType, s.refId, s.key],
      );
      const r = res.rows[0]!;
      return { ledgerId: String(r.ledger_id), balance: Number(r.balance), replayed: r.replayed };
    } catch (err) {
      coinError(err);
    }
  }

  private async flag(
    db: Queryable,
    userId: string,
    kind: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    await db.query(
      `INSERT INTO coin_fraud_flags (user_id, kind, details) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, kind) WHERE resolved_at IS NULL DO NOTHING`,
      [userId, kind, JSON.stringify(details)],
    );
  }

  private async announce(g: GiftTransaction): Promise<void> {
    await this.redis
      .publish(userChannel(g.recipient.userId), frame('gift.received', g))
      .catch(() => 0);
    if (g.context === 'live' && g.contextId) {
      const event: LiveGiftEvent = {
        streamId: g.contextId,
        giftId: g.gift.id,
        animation: g.gift.animation,
        coins: g.coins,
        senderId: g.sender.userId,
        senderName: g.sender.displayName,
        recipientId: g.recipient.userId,
      };
      await this.redis.publish(liveRoom(g.contextId), frame('live.gift', event)).catch(() => 0);
    }
  }

  private async giftById(id: string): Promise<GiftTransaction | null> {
    const { rows } = await this.pool.query<GiftRow>(`${GIFT_SELECT} WHERE t.id = $1`, [id]);
    return rows[0] ? toGift(rows[0]) : null;
  }

  private async giftByKey(senderId: string, key: string): Promise<GiftTransaction | null> {
    const { rows } = await this.pool.query<GiftRow>(
      `${GIFT_SELECT} WHERE t.sender_id = $1 AND t.idempotency_key = $2`,
      [senderId, key],
    );
    return rows[0] ? toGift(rows[0]) : null;
  }

  private async packageFor(
    db: Queryable,
    productId: string,
  ): Promise<{ id: string; coins: number; bonus_coins: number } | null> {
    const { rows } = await db.query<{ id: string; coins: number; bonus_coins: number }>(
      'SELECT id, coins, bonus_coins FROM coin_packages WHERE product_id = $1',
      [productId],
    );
    return rows[0] ?? null;
  }

  /** Whether a store product id is a coin package (the webhook routes on this). */
  async isCoinProduct(productId: string): Promise<boolean> {
    return (await this.packageFor(this.pool, productId)) !== null;
  }

  private async boostMinutes(): Promise<number> {
    const { rows } = await this.pool.query<{ value: unknown }>(
      `SELECT value FROM app_settings WHERE key = 'match.boostMinutes'`,
    );
    const v = rows[0]?.value;
    return typeof v === 'number' && v > 0 ? v : 30;
  }

  private async settings(): Promise<CoinSettings> {
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings
        WHERE key IN ('coins.prices', 'coins.dailySpendLimit', 'coins.newAccountDailySpendLimit',
                      'coins.giftsPerMinute', 'coins.refundsToFreeze', 'billing.acceptSandbox')`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const num = (key: string, fallback: number) => {
      const v = s.get(key);
      return typeof v === 'number' && v > 0 ? Math.floor(v) : fallback;
    };
    const prices = (s.get('coins.prices') ?? {}) as Record<string, unknown>;
    const price = (v: unknown, fallback: number) =>
      typeof v === 'number' && v > 0 ? Math.floor(v) : fallback;
    return {
      prices: { boost: price(prices.boost, 300), superLike: price(prices.superLike, 60) },
      dailySpendLimit: num('coins.dailySpendLimit', 50_000),
      newAccountDailySpendLimit: num('coins.newAccountDailySpendLimit', 5_000),
      giftsPerMinute: num('coins.giftsPerMinute', 20),
      refundsToFreeze: num('coins.refundsToFreeze', 2),
      acceptSandbox: s.get('billing.acceptSandbox') !== false,
    };
  }
}

function decodeCursor(raw: string | undefined): { t: string; id: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString()) as { t?: unknown; id?: unknown };
    if (
      typeof v.t === 'string' &&
      typeof v.id === 'string' &&
      /^[0-9a-f-]{36}$/i.test(v.id) &&
      !Number.isNaN(Date.parse(v.t))
    ) {
      return { t: v.t, id: v.id };
    }
  } catch {
    // fall through
  }
  throw Errors.validation({ cursor: 'Invalid cursor' });
}

function toGift(r: GiftRow): GiftTransaction {
  return {
    id: r.id,
    gift: {
      id: r.gift_id,
      name: r.gift_name,
      coins: r.gift_coins,
      animation: r.animation,
      tier: r.tier,
    },
    coins: r.coins,
    context: r.context,
    contextId: r.context_id,
    sender: { userId: r.sender_id, displayName: r.sender_name ?? 'Minglo member' },
    recipient: { userId: r.recipient_id, displayName: r.recipient_name ?? 'Minglo member' },
    createdAt: r.created_at.toISOString(),
  };
}
