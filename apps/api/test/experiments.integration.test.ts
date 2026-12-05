import { hash } from '@node-rs/argon2';
import { totpCode, totpStep } from '@minglo/security/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

describe('experiments: admin setup, stable assignment, single exposure', () => {
  let h: Harness;
  let admin = '';
  let n = 0;

  const adminCall = async (method: 'GET' | 'POST', url: string, body?: unknown) => {
    const res = await h.app.inject({
      method,
      url,
      remoteAddress: `10.8.0.${++n}`,
      headers: {
        authorization: `Admin ${admin}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      payload: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.statusCode, body: (res.body ? res.json() : {}) as Json };
  };

  beforeAll(async () => {
    h = await createHarness('experiments');
    await h.pool.query(
      `INSERT INTO admin_users (email, display_name, role_id, password_hash)
       SELECT 'exp@minglo.invalid', 'Exp (Dev)', id, $1 FROM admin_roles WHERE key = 'marketing'`,
      [await hash('Admin-pass-1234')],
    );
    const post = async (url: string, body: unknown, token?: string) =>
      (
        await h.app.inject({
          method: 'POST',
          url,
          remoteAddress: '10.8.1.1',
          headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Admin ${token}` } : {}),
          },
          payload: JSON.stringify(body),
        })
      ).json() as Json;
    const login = await post('/v1/admin/auth/login', {
      email: 'exp@minglo.invalid',
      password: 'Admin-pass-1234',
    });
    const setup = (
      await h.app.inject({
        method: 'POST',
        url: '/v1/admin/auth/mfa/setup',
        remoteAddress: '10.8.1.1',
        headers: { authorization: `Admin ${login.token}` },
      })
    ).json() as Json;
    admin = (
      await post(
        '/v1/admin/auth/mfa/verify',
        { code: totpCode(setup.secret, totpStep()) },
        login.token,
      )
    ).token;
  });
  afterAll(async () => {
    await h?.close();
  });

  it('is empty while the flag is off', async () => {
    const m = await h.register();
    const res = await h.call('GET', '/v1/experiments', { token: m.token });
    expect(res.body.assignments).toEqual({});
  });

  it('creates, starts, assigns stably, records one exposure and stops', async () => {
    const bad = await adminCall('POST', '/v1/admin/experiments', {
      key: 'feed.layout',
      description: 'Bigger cards',
      variants: [{ key: 'control', weight: 50 }],
    });
    expect(bad.status).toBe(400);
    expect(
      (
        await adminCall('POST', '/v1/admin/experiments', {
          key: 'feed.layout',
          description: 'Bigger cards',
          variants: [
            { key: 'control', weight: 50 },
            { key: 'big', weight: 50 },
          ],
        })
      ).status,
    ).toBe(204);
    await h.setFlag('analytics.experiments', true);
    const m = await h.register();
    // Draft experiments are not served.
    expect((await h.call('GET', '/v1/experiments', { token: m.token })).body.assignments).toEqual(
      {},
    );
    expect((await adminCall('POST', '/v1/admin/experiments/feed.layout/start')).status).toBe(204);
    expect((await adminCall('POST', '/v1/admin/experiments/feed.layout/start')).status).toBe(409);

    const a1 = await h.call('GET', '/v1/experiments', { token: m.token });
    const a2 = await h.call('GET', '/v1/experiments', { token: m.token });
    const variant = a1.body.assignments['feed.layout'];
    expect(['control', 'big']).toContain(variant);
    expect(a2.body.assignments['feed.layout']).toBe(variant);

    const e1 = await h.call('POST', '/v1/experiments/feed.layout/exposure', { token: m.token });
    await h.call('POST', '/v1/experiments/feed.layout/exposure', { token: m.token });
    expect(e1.body).toEqual({ variant, recorded: true });
    const list = await adminCall('GET', '/v1/admin/experiments');
    expect(list.body.items[0].exposures).toEqual({ [variant]: 1 });

    expect((await adminCall('POST', '/v1/admin/experiments/feed.layout/stop')).status).toBe(204);
    expect((await adminCall('POST', '/v1/admin/experiments/feed.layout/start')).status).toBe(409);
    const gone = await h.call('POST', '/v1/experiments/feed.layout/exposure', { token: m.token });
    expect(gone.status).toBe(404);
    await h.setFlag('analytics.experiments', false);
  });
  it('reports the onboarding funnel and daily sign-ups as aggregates', async () => {
    await h.pool.query(
      `INSERT INTO analytics_events (anonymous_id, name, occurred_at)
       SELECT gen_random_uuid(), 'app.opened', now() FROM generate_series(1, 3)`,
    );
    const res = await adminCall('GET', '/v1/admin/analytics?days=7');
    expect(res.status).toBe(200);
    expect(res.body.funnel[0]).toEqual({ name: 'app.opened', people: 3 });
    expect(res.body.daily).toHaveLength(7);
    expect(res.body.daily[6].signups).toBeGreaterThanOrEqual(2);
    expect(res.body.day7Retention).toHaveProperty('cohort');
  });
});
