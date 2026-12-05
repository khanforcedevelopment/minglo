import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

const AUTH = 'whsec-coins-0123456789abcdef';

describe('Minglo Coins and gifts', () => {
  let h: Harness;
  let stub: http.Server;
  const subscribers = new Map<string, unknown>();

  beforeAll(async () => {
    stub = http.createServer((req, res) => {
      const id = decodeURIComponent((req.url ?? '').split('/').pop() ?? '');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(subscribers.get(id) ?? { subscriber: { subscriptions: {} } }));
    });
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    h = await createHarness('coins', {
      REVENUECAT_WEBHOOK_AUTH: AUTH,
      REVENUECAT_WEBHOOK_SIGNING_SECRET: '',
      REVENUECAT_SECRET_API_KEY: 'sk_test_coins',
      REVENUECAT_API_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}`,
    });
  });

  afterAll(async () => {
    await h?.close();
    await new Promise((r) => stub.close(r));
  });

  const deliver = async (event: Json) => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/billing/webhooks/revenuecat',
      headers: { 'content-type': 'application/json', authorization: AUTH },
      payload: JSON.stringify({ api_version: '1.0', event }),
    });
    return { status: res.statusCode, body: res.json() as Json };
  };

  const buy = (userId: string, product = 'minglo_coins_500', extra: Json = {}) => ({
    id: randomUUID(),
    type: 'NON_RENEWING_PURCHASE',
    event_timestamp_ms: Date.now(),
    app_user_id: userId,
    product_id: product,
    purchased_at_ms: Date.now(),
    environment: 'PRODUCTION',
    store: 'PLAY_STORE',
    transaction_id: `GPA.${randomUUID()}`,
    price: 4.99,
    ...extra,
  });

  const wallet = async (token: string) => (await h.call('GET', '/v1/coins/wallet', { token })).body;
  const key = () => randomUUID().replaceAll('-', '');
  const gift = (token: string, body: Json) =>
    h.call('POST', '/v1/gifts', { token, body: { idempotencyKey: key(), ...body } });
  const ledgerMatches = async (userId: string) => {
    const { rows } = await h.pool.query<{ balance: string; total: string }>(
      `SELECT w.balance, coalesce((SELECT sum(delta) FROM coin_ledger WHERE user_id = w.user_id), 0) AS total
         FROM coin_wallets w WHERE w.user_id = $1`,
      [userId],
    );
    expect(rows[0]!.balance).toBe(rows[0]!.total);
  };

  it('starts empty, lists packages and gifts, and keeps purchases and spending off', async () => {
    const a = await h.register();
    expect(await wallet(a.token)).toEqual({
      balance: 0,
      frozen: false,
      superLikeCredits: 0,
      prices: { boost: 300, superLike: 60 },
      purchases: { available: false },
      gifts: { available: false },
    });
    const packages = (await h.call('GET', '/v1/coins/packages', { token: a.token })).body;
    expect(packages.map((p: Json) => p.coins)).toEqual([100, 500, 1000, 5000, 10000]);
    const catalog = (await h.call('GET', '/v1/gifts/catalog', { token: a.token })).body;
    expect(catalog.map((g: Json) => g.id)).toEqual([
      'rose',
      'heart',
      'teddy_bear',
      'crown',
      'diamond',
      'luxury_car',
      'private_jet',
      'galaxy',
    ]);
    expect((await h.call('POST', '/v1/coins/sync', { token: a.token })).status).toBe(403);
    const b = await h.register();
    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'rose', context: 'profile' })).status,
    ).toBe(403);
  });

  it('credits a verified purchase once and records it in the ledger', async () => {
    const a = await h.register();
    const e = buy(a.userId);
    expect((await deliver(e)).body.outcome).toBe('applied');
    expect((await deliver(e)).body.outcome).toBe('duplicate');
    // The same store transaction in a new event id is still credited once.
    expect((await deliver({ ...e, id: randomUUID() })).body.outcome).toBe('ignored');
    expect((await wallet(a.token)).balance).toBe(500);
    const history = (await h.call('GET', '/v1/coins/history', { token: a.token })).body;
    expect(history.items).toEqual([
      expect.objectContaining({
        delta: 500,
        balanceAfter: 500,
        kind: 'purchase',
        referenceType: 'coin_purchase',
      }),
    ]);
    // There is no route that lets the app change a balance.
    for (const path of ['/v1/coins/wallet', '/v1/coins/credit', '/v1/coins/transfer']) {
      const res = await h.call('POST', path, { token: a.token, body: { balance: 999999 } });
      expect([404, 405]).toContain(res.status);
    }
    await ledgerMatches(a.userId);
  });

  it('reconciles purchases the webhook missed', async () => {
    await h.setFlag('payments.coins', true);
    const a = await h.register();
    subscribers.set(a.userId, {
      subscriber: {
        subscriptions: {},
        non_subscriptions: {
          minglo_coins_1000: [
            {
              id: 'rc1',
              store_transaction_id: 'GPA.sync-1',
              purchase_date: new Date().toISOString(),
              store: 'play_store',
              is_sandbox: false,
            },
          ],
          not_a_coin_pack: [
            { id: 'x', purchase_date: new Date().toISOString(), store: 'play_store' },
          ],
        },
      },
    });
    expect((await h.call('POST', '/v1/coins/sync', { token: a.token })).body.balance).toBe(1000);
    expect((await h.call('POST', '/v1/coins/sync', { token: a.token })).body.balance).toBe(1000);
    // A later webhook for the same transaction does not credit again.
    await deliver(buy(a.userId, 'minglo_coins_1000', { transaction_id: 'GPA.sync-1' }));
    expect((await wallet(a.token)).balance).toBe(1000);
    await h.setFlag('payments.coins', false);
  });

  it('sends gifts once per key, only to people the sender can reach', async () => {
    await h.setFlag('payments.coins', true);
    await h.setFlag('coins.gifts', true);
    const a = await h.register();
    const b = await h.register();
    await deliver(buy(a.userId, 'minglo_coins_100'));

    const k = key();
    const first = await h.call('POST', '/v1/gifts', {
      token: a.token,
      body: { recipientId: b.userId, giftId: 'heart', context: 'profile', idempotencyKey: k },
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ balance: 80, gift: { coins: 20, gift: { id: 'heart' } } });
    const again = await h.call('POST', '/v1/gifts', {
      token: a.token,
      body: { recipientId: b.userId, giftId: 'heart', context: 'profile', idempotencyKey: k },
    });
    expect(again.body).toMatchObject({ balance: 80, gift: { id: first.body.gift.id } });

    const received = (await h.call('GET', '/v1/gifts/history', { token: b.token })).body;
    expect(received.items).toHaveLength(1);
    expect(received.items[0]).toMatchObject({ sender: { userId: a.userId }, coins: 20 });
    // The recipient gets the gift, never coins.
    expect((await wallet(b.token)).balance).toBe(0);

    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'galaxy', context: 'profile' })).body
        .error.code,
    ).toBe('INSUFFICIENT_COINS');
    expect(
      (await gift(a.token, { recipientId: a.userId, giftId: 'rose', context: 'profile' })).status,
    ).toBe(400);
    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'unicorn', context: 'profile' })).body
        .error.code,
    ).toBe('GIFT_NOT_FOUND');
    expect(
      (
        await gift(a.token, {
          recipientId: b.userId,
          giftId: 'rose',
          context: 'chat',
          contextId: randomUUID(),
        })
      ).body.error.code,
    ).toBe('RECIPIENT_UNAVAILABLE');
    await h.pool.query('INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)', [
      b.userId,
      a.userId,
    ]);
    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'rose', context: 'profile' })).body
        .error.code,
    ).toBe('RECIPIENT_UNAVAILABLE');
    expect((await wallet(a.token)).balance).toBe(80);
    await ledgerMatches(a.userId);
  });

  it('allows live gifts to the host or a guest of a live stream the sender is in', async () => {
    const host = await h.register();
    const viewer = await h.register();
    const other = await h.register();
    await deliver(buy(viewer.userId, 'minglo_coins_500'));
    const { rows } = await h.pool.query<{ id: string }>(
      `INSERT INTO live_streams (host_id, title, provider, channel, host_uid)
       VALUES ($1, 'Hello', 'agora', encode(gen_random_bytes(18), 'hex'), 11) RETURNING id`,
      [host.userId],
    );
    const streamId = rows[0]!.id;
    await h.pool.query(
      `INSERT INTO live_participants (stream_id, user_id, role, uid)
       VALUES ($1, $2, 'host', 11), ($1, $3, 'viewer', 12), ($1, $4, 'viewer', 13)`,
      [streamId, host.userId, viewer.userId, other.userId],
    );
    const ok = await gift(viewer.token, {
      recipientId: host.userId,
      giftId: 'crown',
      context: 'live',
      contextId: streamId,
    });
    expect(ok.status).toBe(201);
    expect(ok.body.gift).toMatchObject({ context: 'live', contextId: streamId });
    // Viewers are not gift recipients.
    expect(
      (
        await gift(viewer.token, {
          recipientId: other.userId,
          giftId: 'rose',
          context: 'live',
          contextId: streamId,
        })
      ).body.error.code,
    ).toBe('RECIPIENT_UNAVAILABLE');
    const outbox = await h.pool.query(
      `SELECT 1 FROM outbox_events WHERE event_type = 'gift.sent' AND aggregate_id = $1`,
      [ok.body.gift.id],
    );
    expect(outbox.rowCount).toBe(1);
  });

  it('spends coins atomically under concurrent requests without going negative', async () => {
    const a = await h.register();
    const b = await h.register();
    await deliver(buy(a.userId, 'minglo_coins_100'));
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        gift(a.token, { recipientId: b.userId, giftId: 'heart', context: 'profile' }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(
      results
        .filter((r) => r.status !== 201)
        .every((r) => r.body.error.code === 'INSUFFICIENT_COINS'),
    ).toBe(true);
    expect((await wallet(a.token)).balance).toBe(0);
    await ledgerMatches(a.userId);
  });

  it('buys boosts and extra Super Likes with coins', async () => {
    await h.setFlag('match.enabled', true);
    const a = await h.register();
    await deliver(buy(a.userId, 'minglo_coins_1000'));
    const k = key();
    const boosted = await h.call('POST', '/v1/coins/spend/boost', {
      token: a.token,
      body: { idempotencyKey: k },
    });
    expect(boosted.body.balance).toBe(700);
    // Replaying the same request does not charge twice.
    const replay = await h.call('POST', '/v1/coins/spend/boost', {
      token: a.token,
      body: { idempotencyKey: k },
    });
    expect(replay.body.balance).toBe(700);
    const boosts = await h.pool.query(
      `SELECT source FROM profile_boosts WHERE user_id = $1 AND ends_at > now()`,
      [a.userId],
    );
    expect(boosts.rows).toEqual([{ source: 'purchase' }]);
    expect(
      (
        await h.call('POST', '/v1/coins/spend/boost', {
          token: a.token,
          body: { idempotencyKey: key() },
        })
      ).body.error.code,
    ).toBe('BOOST_ACTIVE');

    const likes = await h.call('POST', '/v1/coins/spend/super-likes', {
      token: a.token,
      body: { idempotencyKey: key(), quantity: 3 },
    });
    expect(likes.body).toMatchObject({ balance: 520, superLikeCredits: 3 });
    expect((await h.call('GET', '/v1/match/quota', { token: a.token })).body.superLikeCredits).toBe(
      3,
    );
    await ledgerMatches(a.userId);
  });

  it('caps daily spending and rate-limits gifts with a fraud flag', async () => {
    const a = await h.register();
    const b = await h.register();
    await deliver(buy(a.userId, 'minglo_coins_10000'));
    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'private_jet', context: 'profile' }))
        .status,
    ).toBe(201);
    // New accounts can spend 5000 coins a day by default.
    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'rose', context: 'profile' })).body
        .error.code,
    ).toBe('COIN_SPEND_LIMIT');

    await h.pool.query(`UPDATE app_settings SET value = '2' WHERE key = 'coins.giftsPerMinute'`);
    const c = await h.register();
    await deliver(buy(c.userId, 'minglo_coins_100'));
    await gift(c.token, { recipientId: b.userId, giftId: 'rose', context: 'profile' });
    await gift(c.token, { recipientId: b.userId, giftId: 'rose', context: 'profile' });
    const third = await gift(c.token, {
      recipientId: b.userId,
      giftId: 'rose',
      context: 'profile',
    });
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('GIFT_RATE_LIMITED');
    const flags = await h.pool.query(
      `SELECT kind FROM coin_fraud_flags WHERE user_id = $1 AND resolved_at IS NULL`,
      [c.userId],
    );
    expect(flags.rows).toEqual([{ kind: 'velocity' }]);
    await h.pool.query(`UPDATE app_settings SET value = '20' WHERE key = 'coins.giftsPerMinute'`);
  });

  it('takes refunded coins back, freezes the wallet after spending and flags it', async () => {
    const a = await h.register();
    const b = await h.register();
    const purchase = buy(a.userId, 'minglo_coins_100');
    await deliver(purchase);
    await gift(a.token, { recipientId: b.userId, giftId: 'teddy_bear', context: 'profile' });
    expect((await wallet(a.token)).balance).toBe(50);

    const refund = {
      ...purchase,
      id: randomUUID(),
      type: 'CANCELLATION',
      cancel_reason: 'CUSTOMER_SUPPORT',
      price: -0.99,
    };
    expect((await deliver(refund)).body.outcome).toBe('applied');
    expect((await deliver({ ...refund, id: randomUUID() })).body.outcome).toBe('ignored');
    const w = await wallet(a.token);
    expect(w).toMatchObject({ balance: 0, frozen: true });
    const row = await h.pool.query(
      'SELECT status, refund_shortfall FROM coin_purchases WHERE transaction_id = $1',
      [purchase.transaction_id],
    );
    expect(row.rows[0]).toEqual({ status: 'refunded', refund_shortfall: 50 });
    const flags = await h.pool.query(
      'SELECT kind FROM coin_fraud_flags WHERE user_id = $1 ORDER BY kind',
      [a.userId],
    );
    expect(flags.rows.map((r) => r.kind)).toEqual(['refund_after_spend']);

    // A frozen wallet can receive coins but cannot spend them.
    await deliver(buy(a.userId, 'minglo_coins_100'));
    expect(
      (await gift(a.token, { recipientId: b.userId, giftId: 'rose', context: 'profile' })).body
        .error.code,
    ).toBe('WALLET_FROZEN');
    await ledgerMatches(a.userId);
  });

  it('keeps the ledger immutable and balances non-negative at the database level', async () => {
    const a = await h.register();
    await deliver(buy(a.userId, 'minglo_coins_100'));
    await expect(
      h.pool.query('UPDATE coin_ledger SET delta = 999999 WHERE user_id = $1', [a.userId]),
    ).rejects.toThrow(/append-only/);
    await expect(
      h.pool.query('DELETE FROM coin_ledger WHERE user_id = $1', [a.userId]),
    ).rejects.toThrow(/append-only/);
    await expect(
      h.pool.query('UPDATE coin_wallets SET balance = -1 WHERE user_id = $1', [a.userId]),
    ).rejects.toThrow(/coin_wallets_non_negative/);
    await expect(
      h.pool.query(
        `SELECT * FROM apply_coin_delta($1, -500, 'gift', 'gift', 'x', 'too-much-1', NULL)`,
        [a.userId],
      ),
    ).rejects.toMatchObject({ code: 'MC001' });
    // Deleting the account still removes its coin records.
    await h.pool.query('DELETE FROM users WHERE id = $1', [a.userId]);
    const left = await h.pool.query('SELECT 1 FROM coin_ledger WHERE user_id = $1', [a.userId]);
    expect(left.rowCount).toBe(0);
  });
});
