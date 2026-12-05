import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

describe('growth: referrals, rewards, announcements, preferences, analytics and ads', () => {
  let h: Harness;
  let keyServer: http.Server;
  const adKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const KEY_ID = '3335741209';

  beforeAll(async () => {
    keyServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          keys: [
            {
              keyId: Number(KEY_ID),
              pem: adKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
              base64: adKey.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
            },
          ],
        }),
      );
    });
    await new Promise<void>((r) => keyServer.listen(0, '127.0.0.1', r));
    h = await createHarness('growth', {
      ADMOB_SSV_KEYS_URL: `http://127.0.0.1:${(keyServer.address() as AddressInfo).port}/keys.json`,
    });
  });

  afterAll(async () => {
    await h?.close();
    await new Promise((r) => keyServer.close(r));
  });

  /** Builds an AdMob SSV query string signed like Google does. */
  const ssvQuery = (params: Record<string, string>, privateKey = adKey.privateKey) => {
    const content = new URLSearchParams(params).toString();
    const signature = sign('sha256', Buffer.from(content), {
      key: privateKey,
      dsaEncoding: 'der',
    }).toString('base64url');
    return `${content}&signature=${signature}&key_id=${KEY_ID}`;
  };
  let ipN = 1;
  const nextIp = () => `192.0.2.${ipN++}`;
  const ssv = (q: string) => h.call('GET', `/v1/ads/admob/ssv?${q}`);
  const credits = async (userId: string) =>
    (
      await h.pool.query<{ remaining: number }>(
        `SELECT remaining FROM consumable_credits WHERE user_id = $1 AND kind = 'super_like'`,
        [userId],
      )
    ).rows[0]?.remaining ?? 0;

  it('keeps every growth feature off until its flag is on', async () => {
    const a = await h.register();
    const ref = (await h.call('GET', '/v1/growth/referral', { token: a.token })).body;
    expect(ref).toMatchObject({ available: false, code: null, link: null, canClaim: false });
    expect(
      (
        await h.call('POST', '/v1/growth/referral/claim', {
          ip: nextIp(),
          token: a.token,
          body: { code: 'ABCDEFGH' },
        })
      ).status,
    ).toBe(403);
    expect((await h.call('POST', '/v1/growth/welcome', { token: a.token })).status).toBe(403);
    expect((await h.call('GET', '/v1/growth/announcements', { token: a.token })).body).toEqual([]);
    const ads = (await h.call('GET', '/v1/ads/config', { token: a.token })).body;
    expect(ads).toMatchObject({
      enabled: false,
      adFree: false,
      interstitial: { available: false },
      rewarded: { available: false, remainingToday: 5 },
    });
  });

  it('gives each member one invite code and records a claim from a new account', async () => {
    await h.setFlag('growth.referrals', true);
    const inviter = await h.register();
    const first = (await h.call('GET', '/v1/growth/referral', { token: inviter.token })).body;
    expect(first.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(first.link).toBe(`https://minglo.example/i/${first.code}`);
    const again = (await h.call('GET', '/v1/growth/referral', { token: inviter.token })).body;
    expect(again.code).toBe(first.code);

    const own = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: inviter.token,
      body: { code: first.code },
    });
    expect(own.body.error.code).toBe('REFERRAL_SELF');

    const friend = await h.register();
    const bad = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: friend.token,
      body: { code: 'ZZZZZZZZ' },
    });
    expect(bad.body.error.code).toBe('REFERRAL_INVALID');
    const ok = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: friend.token,
      body: { code: first.code.toLowerCase(), source: 'qr' },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.canClaim).toBe(false);
    const twice = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: friend.token,
      body: { code: first.code },
    });
    expect(twice.body.error.code).toBe('REFERRAL_ALREADY_CLAIMED');

    // The friend cannot then invite the inviter back.
    const friendCode = (await h.call('GET', '/v1/growth/referral', { token: friend.token })).body
      .code;
    await h.pool.query(`UPDATE users SET created_at = now() WHERE id = $1`, [inviter.userId]);
    const back = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: inviter.token,
      body: { code: friendCode },
    });
    expect(back.body.error.code).toBe('REFERRAL_INVALID');

    const summary = (await h.call('GET', '/v1/growth/referral', { token: inviter.token })).body;
    expect(summary).toMatchObject({ invited: 1, pending: 1, rewarded: 0, pointsEarned: 0 });
    // Nothing is paid at claim time.
    const points = await h.pool.query(
      `SELECT 1 FROM reward_ledger WHERE user_id = ANY($1::uuid[]) AND reason LIKE 'referral%'`,
      [[inviter.userId, friend.userId]],
    );
    expect(points.rowCount).toBe(0);
    const outbox = await h.pool.query(
      `SELECT 1 FROM outbox_events WHERE event_type = 'referral.claimed' AND aggregate_id = $1`,
      [friend.userId],
    );
    expect(outbox.rowCount).toBe(1);
  });

  it('refuses old accounts and records shared-device sign-ups as rejected', async () => {
    await h.setFlag('growth.referrals', true);
    const inviter = await h.register();
    const code = (await h.call('GET', '/v1/growth/referral', { token: inviter.token })).body.code;
    const old = await h.register();
    await h.pool.query(`UPDATE users SET created_at = now() - interval '30 days' WHERE id = $1`, [
      old.userId,
    ]);
    const late = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: old.token,
      body: { code },
    });
    expect(late.body.error.code).toBe('REFERRAL_TOO_LATE');

    const twin = await h.register();
    await h.pool.query(
      `INSERT INTO user_devices (user_id, installation_hash, platform)
       SELECT $1, installation_hash, platform FROM user_devices WHERE user_id = $2 LIMIT 1`,
      [twin.userId, inviter.userId],
    );
    const res = await h.call('POST', '/v1/growth/referral/claim', {
      ip: nextIp(),
      token: twin.token,
      body: { code },
    });
    expect(res.status).toBe(200);
    const { rows } = await h.pool.query<{ status: string; reject_reason: string }>(
      'SELECT status, reject_reason FROM referrals WHERE referred_id = $1',
      [twin.userId],
    );
    expect(rows[0]).toEqual({ status: 'rejected', reject_reason: 'same_device' });
  });

  it('pays the welcome reward once', async () => {
    await h.setFlag('growth.welcomeReward', true);
    const a = await h.register();
    expect((await h.call('POST', '/v1/growth/welcome', { token: a.token })).body).toEqual({
      points: 25,
      alreadyClaimed: false,
    });
    expect((await h.call('POST', '/v1/growth/welcome', { token: a.token })).body).toEqual({
      points: 25,
      alreadyClaimed: true,
    });
    const { rows } = await h.pool.query<{ sum: string }>(
      `SELECT sum(points) FROM reward_ledger WHERE user_id = $1 AND reason = 'welcome'`,
      [a.userId],
    );
    expect(rows[0]!.sum).toBe('25');
  });

  it('shows announcements by audience, language, country and window, and hides dismissed ones', async () => {
    await h.setFlag('growth.announcements', true);
    const a = await h.register();
    const add = async (fields: Json) => {
      const { rows } = await h.pool.query<{ id: string }>(
        `INSERT INTO announcements (kind, title, body, audience, locale, countries, starts_at, ends_at, priority, action_path, action_label)
         VALUES ($1, $2, 'Body', $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          fields.kind ?? 'feature',
          fields.title,
          fields.audience ?? 'all',
          fields.locale ?? null,
          fields.countries ?? [],
          fields.startsAt ?? new Date(Date.now() - 60_000),
          fields.endsAt ?? null,
          fields.priority ?? 0,
          fields.actionPath ?? null,
          fields.actionLabel ?? null,
        ],
      );
      return rows[0]!.id;
    };
    const everyone = await add({
      title: 'Everyone',
      priority: 1,
      actionPath: '/wallet',
      actionLabel: 'Open',
    });
    await add({ title: 'New members', kind: 'campaign', audience: 'new' });
    await add({ title: 'Paid only', audience: 'paid' });
    await add({ title: 'Arabic only', locale: 'ar' });
    await add({ title: 'UAE only', countries: ['AE'] });
    await add({ title: 'Pakistan', countries: ['PK'] });
    await add({ title: 'Later', startsAt: new Date(Date.now() + 3_600_000) });
    await add({
      title: 'Ended',
      endsAt: new Date(Date.now() - 1000),
      startsAt: new Date(Date.now() - 7_200_000),
    });
    const list = (await h.call('GET', '/v1/growth/announcements', { token: a.token }))
      .body as Json[];
    expect(list.map((x) => x.title).sort()).toEqual(['Everyone', 'New members', 'Pakistan']);
    expect(list[0]).toMatchObject({
      title: 'Everyone',
      actionPath: '/wallet',
      actionLabel: 'Open',
    });
    expect(
      (await h.call('POST', `/v1/growth/announcements/${everyone}/dismiss`, { token: a.token }))
        .status,
    ).toBe(204);
    const after = (await h.call('GET', '/v1/growth/announcements', { token: a.token }))
      .body as Json[];
    expect(after.map((x) => x.title)).not.toContain('Everyone');
  });

  it('stores push preferences with marketing off by default', async () => {
    const a = await h.register();
    const get = (await h.call('GET', '/v1/notification-preferences', { token: a.token })).body;
    expect(get).toMatchObject({ messages: true, marketing: false });
    const upd = await h.call('PATCH', '/v1/notification-preferences', {
      token: a.token,
      body: { gifts: false, marketing: true },
    });
    expect(upd.body).toMatchObject({ gifts: false, marketing: true, messages: true });
    expect(
      (
        await h.call('PATCH', '/v1/notification-preferences', {
          token: a.token,
          body: { spam: true },
        })
      ).status,
    ).toBe(400);
    expect(
      (await h.call('GET', '/v1/notification-preferences', { token: a.token })).body.gifts,
    ).toBe(false);
  });

  it('accepts only whitelisted onboarding events, with or without a token', async () => {
    const anonymousId = randomUUID();
    const now = new Date().toISOString();
    const batch = (events: Json[]) => ({
      anonymousId,
      platform: 'android',
      appVersion: '0.1.0',
      events,
    });
    expect(
      (
        await h.call('POST', '/v1/analytics/events', {
          body: batch([{ name: 'app.opened', occurredAt: now }]),
        })
      ).body,
    ).toEqual({ accepted: 0 });
    await h.setFlag('analytics.onboarding', true);
    const pre = await h.call('POST', '/v1/analytics/events', {
      body: batch([
        { name: 'onboarding.started', occurredAt: now },
        { name: 'onboarding.step_viewed', occurredAt: now, properties: { step: 'photos' } },
      ]),
    });
    expect(pre.body).toEqual({ accepted: 2 });
    const unknown = await h.call('POST', '/v1/analytics/events', {
      body: batch([{ name: 'message.text', occurredAt: now }]),
    });
    expect(unknown.status).toBe(400);
    const pii = await h.call('POST', '/v1/analytics/events', {
      body: batch([{ name: 'signup.completed', occurredAt: now, properties: { email: 'a@b.co' } }]),
    });
    expect(pii.status).toBe(400);
    const a = await h.register();
    const signedIn = await h.call('POST', '/v1/analytics/events', {
      token: a.token,
      body: batch([{ name: 'signup.completed', occurredAt: now, properties: { method: 'email' } }]),
    });
    expect(signedIn.body).toEqual({ accepted: 1 });
    const { rows } = await h.pool.query<{ user_id: string | null; name: string }>(
      'SELECT user_id, name FROM analytics_events WHERE anonymous_id = $1 ORDER BY id',
      [anonymousId],
    );
    expect(rows.map((r) => [r.name, r.user_id])).toEqual([
      ['onboarding.started', null],
      ['onboarding.step_viewed', null],
      ['signup.completed', a.userId],
    ]);
  });

  it('turns ads off for ad-free plans and records the personalised-ads choice', async () => {
    await h.setFlag('ads.enabled', true);
    await h.setFlag('ads.interstitial', true);
    const free = await h.register();
    const cfg = (await h.call('GET', '/v1/ads/config', { token: free.token })).body;
    expect(cfg).toMatchObject({
      enabled: true,
      adFree: false,
      nativeEvery: 8,
      interstitial: { available: true, minSeconds: 240, perSession: 3 },
    });
    const vip = await h.register();
    await h.pool.query(
      `INSERT INTO membership_grants (user_id, tier, source, starts_at, ends_at)
       VALUES ($1, 'gold', 'admin', now(), now() + interval '30 days')`,
      [vip.userId],
    );
    const paid = (await h.call('GET', '/v1/ads/config', { token: vip.token })).body;
    expect(paid).toMatchObject({
      enabled: false,
      adFree: true,
      interstitial: { available: false },
    });
    expect(
      (
        await h.call('POST', '/v1/ads/consent', {
          token: free.token,
          body: { personalized: false },
        })
      ).status,
    ).toBe(204);
    const { rows } = await h.pool.query<{ granted: boolean }>(
      `SELECT granted FROM consent_records WHERE user_id = $1 AND consent_type = 'ads_personalization'`,
      [free.userId],
    );
    expect(rows).toEqual([{ granted: false }]);
  });

  it('pays rewarded ads only from a verified AdMob callback, once, within the daily cap', async () => {
    await h.setFlag('ads.enabled', true);
    await h.setFlag('ads.rewarded', true);
    const a = await h.register();
    const params = (tx: string) => ({
      ad_network: '5450213213286189855',
      ad_unit: '1234567890',
      reward_amount: '1',
      reward_item: 'super_like',
      timestamp: String(Date.now()),
      transaction_id: tx,
      user_id: a.userId,
    });
    // Forged: signed with another key.
    const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    expect((await ssv(ssvQuery(params('tx-forged'), other.privateKey))).status).toBe(401);
    // Tampered: the reward changed after signing.
    const good = ssvQuery(params('tx-1'));
    expect((await ssv(good.replace('reward_amount=1', 'reward_amount=9'))).status).toBe(401);
    expect((await ssv('transaction_id=x')).status).toBe(401);

    expect((await ssv(good)).body).toEqual({ outcome: 'rewarded' });
    expect((await ssv(good)).body).toEqual({ outcome: 'duplicate' });
    expect(await credits(a.userId)).toBe(1);
    for (let i = 2; i <= 6; i += 1) await ssv(ssvQuery(params(`tx-${i}`)));
    expect(await credits(a.userId)).toBe(5);
    const cfg = (await h.call('GET', '/v1/ads/config', { token: a.token })).body;
    expect(cfg.rewarded).toMatchObject({ available: true, remainingToday: 0 });

    // Unknown or missing users are acknowledged without paying.
    expect(
      (await ssv(ssvQuery({ ...params('tx-anon'), user_id: randomUUID() }))).body.outcome,
    ).toBe('inactive_user');
  });
});
