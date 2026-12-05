import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

const AUTH = 'whsec-test-0123456789abcdef';
const SIGNING = 'sign-test-0123456789abcdef';

describe('memberships (RevenueCat)', () => {
  let h: Harness;
  let stub: http.Server;
  /** What the fake RevenueCat REST API returns, per app user id. */
  const subscribers = new Map<string, unknown>();
  let lookups = 0;

  beforeAll(async () => {
    stub = http.createServer((req, res) => {
      lookups += 1;
      const ok = req.headers.authorization === 'Bearer sk_test_minglo';
      const id = decodeURIComponent((req.url ?? '').split('/').pop() ?? '');
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify(subscribers.get(id) ?? { subscriber: { subscriptions: {} } }));
    });
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    const port = (stub.address() as AddressInfo).port;
    h = await createHarness('billing', {
      REVENUECAT_WEBHOOK_AUTH: AUTH,
      REVENUECAT_WEBHOOK_SIGNING_SECRET: SIGNING,
      REVENUECAT_SECRET_API_KEY: 'sk_test_minglo',
      REVENUECAT_API_URL: `http://127.0.0.1:${port}`,
    });
  });

  afterAll(async () => {
    await h?.close();
    await new Promise((r) => stub.close(r));
  });

  const signed = (raw: string, t = Math.floor(Date.now() / 1000), secret = SIGNING) =>
    `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

  const deliver = async (
    event: Json,
    headers: Record<string, string> | null = null,
  ): Promise<{ status: number; body: Json }> => {
    const raw = JSON.stringify({ api_version: '1.0', event });
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/billing/webhooks/revenuecat',
      headers: headers ?? {
        'content-type': 'application/json',
        authorization: `Bearer ${AUTH}`,
        'x-revenuecat-webhook-signature': signed(raw),
      },
      payload: raw,
    });
    return { status: res.statusCode, body: res.body ? (res.json() as Json) : {} };
  };

  let clock = Date.now() - 60_000;
  const event = (type: string, userId: string, extra: Json = {}): Json => {
    clock += 1000;
    return {
      id: randomUUID(),
      type,
      event_timestamp_ms: clock,
      app_user_id: userId,
      original_app_user_id: userId,
      aliases: [userId],
      product_id: 'minglo_gold_monthly',
      entitlement_ids: ['gold'],
      period_type: 'NORMAL',
      purchased_at_ms: clock - 500,
      expiration_at_ms: clock + 30 * 86_400_000,
      environment: 'PRODUCTION',
      store: 'APP_STORE',
      transaction_id: `tx-${randomUUID()}`,
      original_transaction_id: `otx-${userId}`,
      price: 9.99,
      currency: 'USD',
      subscriber_attributes: { $email: { value: 'private@example.com' } },
      ...extra,
    };
  };

  const membership = async (token: string) =>
    (await h.call('GET', '/v1/billing/membership', { token })).body;

  it('starts on Minglo Free and lists store products without prices', async () => {
    const a = await h.register();
    const m = await membership(a.token);
    expect(m).toMatchObject({
      tier: 'free',
      source: 'free',
      subscriptions: [],
      purchases: { available: false, promoCodes: false },
    });
    expect(m.limits).toMatchObject({ dailyLikes: 50, advancedPrivacy: false });
    const products = await h.call('GET', '/v1/billing/products', { token: a.token });
    expect(products.body).toHaveLength(18);
    expect(products.body).toContainEqual({
      productId: 'minglo_vip:annual',
      store: 'play_store',
      tier: 'vip',
      period: 'annual',
      trialDays: 0,
    });
    // Purchases are switched off until the owner enables them.
    expect((await h.call('POST', '/v1/billing/sync', { token: a.token })).status).toBe(403);
  });

  it('refuses webhooks without the right secret or signature', async () => {
    const a = await h.register();
    const e = event('INITIAL_PURCHASE', a.userId);
    const raw = JSON.stringify({ api_version: '1.0', event: e });
    const base = { 'content-type': 'application/json' };
    expect((await deliver(e, base)).status).toBe(401);
    expect(
      (
        await deliver(e, {
          ...base,
          authorization: 'Bearer wrong-secret-000000',
          'x-revenuecat-webhook-signature': signed(raw),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await deliver(e, {
          ...base,
          authorization: `Bearer ${AUTH}`,
          'x-revenuecat-webhook-signature': signed(raw, undefined, 'another-secret-000000'),
        })
      ).status,
    ).toBe(401);
    const stale = Math.floor(Date.now() / 1000) - 3600;
    expect(
      (
        await deliver(e, {
          ...base,
          authorization: `Bearer ${AUTH}`,
          'x-revenuecat-webhook-signature': signed(raw, stale),
        })
      ).status,
    ).toBe(401);
    // A client cannot claim a membership through any user-facing route either.
    expect((await membership(a.token)).tier).toBe('free');
    const { rows } = await h.pool.query('SELECT 1 FROM billing_events WHERE id = $1', [e.id]);
    expect(rows).toHaveLength(0);
  });

  it('grants, renews, cancels and expires a subscription exactly once per event', async () => {
    const a = await h.register();
    const buy = event('INITIAL_PURCHASE', a.userId);
    const first = await deliver(buy);
    expect(first).toMatchObject({ status: 200, body: { received: true, outcome: 'applied' } });
    // Retried delivery of the same event is a no-op.
    expect((await deliver(buy)).body.outcome).toBe('duplicate');

    let m = await membership(a.token);
    expect(m).toMatchObject({ tier: 'gold', source: 'purchase', willRenew: true });
    expect(m.subscriptions).toEqual([
      expect.objectContaining({
        productId: 'minglo_gold_monthly',
        status: 'active',
        sandbox: false,
      }),
    ]);
    expect((await h.call('GET', '/v1/match/quota', { token: a.token })).body.tier).toBe('gold');

    const stored = await h.pool.query<{ payload: Json; outcome: string; user_id: string }>(
      'SELECT payload, outcome, user_id FROM billing_events WHERE id = $1',
      [buy.id],
    );
    expect(stored.rows[0]).toMatchObject({ outcome: 'applied', user_id: a.userId });
    expect(JSON.stringify(stored.rows[0]!.payload)).not.toContain('private@example.com');
    const price = await h.pool.query(
      `SELECT last_price_usd FROM membership_products WHERE product_id = 'minglo_gold_monthly'`,
    );
    expect(Number(price.rows[0].last_price_usd)).toBe(9.99);

    const older = { ...event('RENEWAL', a.userId), event_timestamp_ms: clock - 50_000 };
    const cancel = event('CANCELLATION', a.userId, { cancel_reason: 'UNSUBSCRIBE' });
    expect((await deliver(cancel)).body.outcome).toBe('applied');
    m = await membership(a.token);
    expect(m).toMatchObject({ tier: 'gold', willRenew: false });

    // An out-of-order older event does not undo the cancellation.
    expect((await deliver(older)).body.outcome).toBe('ignored');
    expect((await membership(a.token)).willRenew).toBe(false);

    const expire = event('EXPIRATION', a.userId, {
      expiration_reason: 'UNSUBSCRIBE',
      expiration_at_ms: clock,
    });
    expect((await deliver(expire)).body.outcome).toBe('applied');
    m = await membership(a.token);
    expect(m.tier).toBe('free');
    expect(m.subscriptions[0].status).toBe('expired');
  });

  it('revokes on refund and keeps the tier through a billing grace period', async () => {
    const a = await h.register();
    await deliver(event('INITIAL_PURCHASE', a.userId, { product_id: 'minglo_vip_annual' }));
    expect((await membership(a.token)).tier).toBe('vip');
    const refund = event('CANCELLATION', a.userId, {
      product_id: 'minglo_vip_annual',
      cancel_reason: 'CUSTOMER_SUPPORT',
      price: -59.99,
    });
    expect((await deliver(refund)).body.outcome).toBe('applied');
    const m = await membership(a.token);
    expect(m.tier).toBe('free');
    expect(m.subscriptions[0]).toMatchObject({ status: 'refunded', willRenew: false });

    const b = await h.register();
    const now = Date.now();
    await deliver(
      event('INITIAL_PURCHASE', b.userId, {
        product_id: 'minglo_plus:monthly',
        store: 'PLAY_STORE',
        period_type: 'TRIAL',
        price: 0,
      }),
    );
    let mb = await membership(b.token);
    expect(mb.tier).toBe('plus');
    expect(mb.subscriptions[0]).toMatchObject({ status: 'trial', store: 'play_store' });
    await deliver(
      event('BILLING_ISSUE', b.userId, {
        product_id: 'minglo_plus:monthly',
        store: 'PLAY_STORE',
        expiration_at_ms: now - 1000,
        grace_period_expiration_at_ms: now + 3 * 86_400_000,
      }),
    );
    mb = await membership(b.token);
    expect(mb.tier).toBe('plus');
    expect(mb.subscriptions[0].status).toBe('billing_issue');
  });

  it('ignores test events, unknown people and products that are not memberships', async () => {
    const a = await h.register();
    expect((await deliver(event('TEST', a.userId))).body.outcome).toBe('ignored');
    expect((await deliver(event('INITIAL_PURCHASE', randomUUID()))).body.outcome).toBe('ignored');
    expect((await deliver(event('INITIAL_PURCHASE', '$RCAnonymousID:abc'))).body.outcome).toBe(
      'ignored',
    );
    expect(
      (
        await deliver(
          event('NON_RENEWING_PURCHASE', a.userId, {
            product_id: 'minglo_sticker_pack',
            entitlement_ids: [],
          }),
        )
      ).body.outcome,
    ).toBe('ignored');
    expect((await deliver(event('INVOICE_ISSUANCE', a.userId))).body.outcome).toBe('ignored');
    expect((await membership(a.token)).tier).toBe('free');
  });

  it('moves purchases on a RevenueCat transfer', async () => {
    const from = await h.register();
    const to = await h.register();
    await deliver(event('INITIAL_PURCHASE', from.userId));
    expect((await membership(from.token)).tier).toBe('gold');
    const transfer = {
      id: randomUUID(),
      type: 'TRANSFER',
      event_timestamp_ms: Date.now(),
      transferred_from: [from.userId],
      transferred_to: [to.userId],
    };
    expect((await deliver(transfer)).body.outcome).toBe('applied');
    expect((await membership(from.token)).tier).toBe('free');
    expect((await membership(to.token)).tier).toBe('gold');
  });

  it('restores purchases only from the store record, never from the app', async () => {
    await h.setFlag('payments.subscriptions', true);
    const a = await h.register();
    expect((await membership(a.token)).purchases.available).toBe(true);
    // The body is ignored: the app cannot say what it bought.
    const before = lookups;
    const none = await h.call('POST', '/v1/billing/sync', {
      token: a.token,
      body: { tier: 'vip' },
    });
    expect(none.status).toBe(200);
    expect(none.body.tier).toBe('free');
    expect(lookups).toBeGreaterThan(before);

    const future = new Date(Date.now() + 10 * 86_400_000).toISOString();
    subscribers.set(a.userId, {
      subscriber: {
        subscriptions: {
          minglo_vip_monthly: {
            store: 'app_store',
            is_sandbox: true,
            period_type: 'normal',
            purchase_date: new Date(Date.now() - 86_400_000).toISOString(),
            original_purchase_date: new Date(Date.now() - 86_400_000).toISOString(),
            expires_date: future,
            unsubscribe_detected_at: null,
            billing_issues_detected_at: null,
            refunded_at: null,
            store_transaction_id: 'restored-1',
          },
          some_other_product: { store: 'app_store', purchase_date: future, expires_date: future },
        },
      },
    });
    const restored = await h.call('POST', '/v1/billing/sync', { token: a.token });
    expect(restored.body).toMatchObject({ tier: 'vip', source: 'purchase', willRenew: true });
    expect(restored.body.subscriptions).toEqual([
      expect.objectContaining({ productId: 'minglo_vip_monthly', sandbox: true }),
    ]);
    // Syncing again does not create a second subscription.
    const again = await h.call('POST', '/v1/billing/sync', { token: a.token });
    expect(again.body.subscriptions).toHaveLength(1);

    // Sandbox purchases can be switched off.
    await h.pool.query(
      `UPDATE app_settings SET value = 'false' WHERE key = 'billing.acceptSandbox'`,
    );
    const b = await h.register();
    await deliver(event('INITIAL_PURCHASE', b.userId, { environment: 'SANDBOX' }));
    expect((await membership(b.token)).tier).toBe('free');
    await h.pool.query(
      `UPDATE app_settings SET value = 'true' WHERE key = 'billing.acceptSandbox'`,
    );
    await h.setFlag('payments.subscriptions', false);
  });

  it('redeems promo codes once, within limits, and unlocks VIP privacy', async () => {
    const a = await h.register();
    expect(
      (await h.call('POST', '/v1/billing/promo', { token: a.token, body: { code: 'WELCOME-VIP' } }))
        .status,
    ).toBe(403);
    await h.setFlag('payments.promoCodes', true);
    await h.pool.query(
      `INSERT INTO membership_offers (code, tier, days, max_redemptions, new_members_only)
       VALUES ('WELCOME-VIP', 'vip', 7, 2, true), ('ONE-ONLY', 'plus', 30, 1, false)`,
    );

    const incognito = () =>
      h.call('PATCH', '/v1/profiles/me/privacy', { token: a.token, body: { incognito: true } });
    expect((await incognito()).body.error.code).toBe('PREMIUM_REQUIRED');

    const ok = await h.call('POST', '/v1/billing/promo', {
      token: a.token,
      body: { code: 'welcome-vip' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ tier: 'vip', source: 'promo' });
    expect(ok.body.limits.advancedPrivacy).toBe(true);
    expect((await incognito()).status).toBe(200);

    const twice = await h.call('POST', '/v1/billing/promo', {
      token: a.token,
      body: { code: 'WELCOME-VIP' },
    });
    expect(twice.body.error.code).toBe('PROMO_ALREADY_USED');
    expect(
      (await h.call('POST', '/v1/billing/promo', { token: a.token, body: { code: 'NOPE-0000' } }))
        .body.error.code,
    ).toBe('PROMO_INVALID');

    // New-members-only codes are refused after a purchase.
    const payer = await h.register();
    await deliver(event('INITIAL_PURCHASE', payer.userId));
    expect(
      (
        await h.call('POST', '/v1/billing/promo', {
          token: payer.token,
          body: { code: 'WELCOME-VIP' },
        })
      ).body.error.code,
    ).toBe('PROMO_NOT_ELIGIBLE');

    const b = await h.register();
    const c = await h.register();
    expect(
      (await h.call('POST', '/v1/billing/promo', { token: b.token, body: { code: 'ONE-ONLY' } }))
        .status,
    ).toBe(200);
    expect(
      (await h.call('POST', '/v1/billing/promo', { token: c.token, body: { code: 'ONE-ONLY' } }))
        .body.error.code,
    ).toBe('PROMO_EXHAUSTED');
    await h.setFlag('payments.promoCodes', false);
  });

  it('lists exclusive features for the tiers that unlock them', async () => {
    await h.pool.query(
      `UPDATE app_settings SET value = '{"vipBadge":"vip","goldLounge":"gold","bad key!":"vip"}'
        WHERE key = 'membership.exclusiveFeatures'`,
    );
    const a = await h.register();
    expect((await membership(a.token)).exclusiveFeatures).toEqual([]);
    await h.pool.query(
      `INSERT INTO membership_grants (user_id, tier, source) VALUES ($1, 'vip', 'admin')`,
      [a.userId],
    );
    const m = await membership(a.token);
    expect(m).toMatchObject({ tier: 'vip', source: 'admin', expiresAt: null });
    expect(m.exclusiveFeatures).toEqual(['goldLounge', 'vipBadge']);
  });
});
