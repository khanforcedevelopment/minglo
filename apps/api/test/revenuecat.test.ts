import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseSubscriber, verifyRevenueCatWebhook } from '../src/billing/revenuecat';

const body = Buffer.from('{"api_version":"1.0","event":{"id":"e1","type":"TEST"}}');
const sign = (t: number, secret = 'signing-secret-123456') =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex')}`;

describe('RevenueCat webhook verification', () => {
  const now = 1_800_000_000_000;
  const t = now / 1000;

  it('refuses everything when no secret is configured', () => {
    expect(verifyRevenueCatWebhook({}, { authorization: 'anything' }, body, now)).toBe(false);
  });

  it('checks the Authorization header, with or without Bearer', () => {
    const cfg = { auth: 'auth-secret-1234567' };
    expect(verifyRevenueCatWebhook(cfg, { authorization: 'auth-secret-1234567' }, body, now)).toBe(
      true,
    );
    expect(
      verifyRevenueCatWebhook(cfg, { authorization: 'Bearer auth-secret-1234567' }, body, now),
    ).toBe(true);
    expect(
      verifyRevenueCatWebhook(cfg, { authorization: 'Bearer auth-secret-1234568' }, body, now),
    ).toBe(false);
    expect(verifyRevenueCatWebhook(cfg, {}, body, now)).toBe(false);
  });

  it('checks the HMAC signature over the raw body and its timestamp', () => {
    const cfg = { signingSecret: 'signing-secret-123456' };
    const h = (sig: string) => ({ 'x-revenuecat-webhook-signature': sig });
    expect(verifyRevenueCatWebhook(cfg, h(sign(t)), body, now)).toBe(true);
    expect(verifyRevenueCatWebhook(cfg, h(sign(t, 'other-secret-0000000')), body, now)).toBe(false);
    expect(verifyRevenueCatWebhook(cfg, h(sign(t - 600)), body, now)).toBe(false);
    expect(verifyRevenueCatWebhook(cfg, h(sign(t)), Buffer.from(`${body} `), now)).toBe(false);
    expect(verifyRevenueCatWebhook(cfg, h('garbage'), body, now)).toBe(false);
  });

  it('needs both checks when both secrets are set', () => {
    const cfg = { auth: 'auth-secret-1234567', signingSecret: 'signing-secret-123456' };
    const sig = sign(t);
    expect(verifyRevenueCatWebhook(cfg, { 'x-revenuecat-webhook-signature': sig }, body, now)).toBe(
      false,
    );
    expect(
      verifyRevenueCatWebhook(
        cfg,
        { authorization: 'auth-secret-1234567', 'x-revenuecat-webhook-signature': sig },
        body,
        now,
      ),
    ).toBe(true);
  });
});

describe('RevenueCat subscriber parsing', () => {
  it('reads subscriptions defensively', () => {
    const subs = parseSubscriber({
      subscriber: {
        subscriptions: {
          minglo_gold_monthly: {
            store: 'play_store',
            is_sandbox: false,
            period_type: 'trial',
            purchase_date: '2026-12-01T00:00:00Z',
            expires_date: '2027-01-01T00:00:00Z',
            unsubscribe_detected_at: '2026-12-02T00:00:00Z',
            refunded_at: null,
          },
          broken: { store: 'app_store' },
        },
      },
    });
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({
      productId: 'minglo_gold_monthly',
      store: 'play_store',
      periodType: 'trial',
      refundedAt: null,
    });
    expect(subs[0]!.unsubscribedAt?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(parseSubscriber(null)).toEqual([]);
    expect(parseSubscriber({ subscriber: {} })).toEqual([]);
  });
});
