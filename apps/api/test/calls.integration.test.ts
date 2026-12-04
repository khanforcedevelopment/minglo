import { createRequire } from 'node:module';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

const require = createRequire(`${process.cwd()}/`);
const { AccessToken2 } = require('agora-token/src/AccessToken2') as {
  AccessToken2: new () => {
    from_string(token: string): boolean;
    verifySignature(cert: string): boolean;
    appId: string;
    expire: number;
    services: { __channel_name: Buffer; __uid: Buffer }[];
  };
};

const APP_ID = 'a'.repeat(32);
const CERT = '0123456789abcdef0123456789abcdef';

/**
 * Calls against real Postgres and Redis: flags, provider and region gating,
 * consent (only the callee can accept), busy handling, short-lived signed
 * tokens, missed calls, history, blocks ending a live call, reports and limits.
 */
describe('calls (integration)', () => {
  let h: Harness;
  let sub: Redis;
  const events: { channel: string; event: Json }[] = [];

  interface Person {
    userId: string;
    token: string;
  }

  const person = async (): Promise<Person> => h.register({} as never);
  const call = (p: Person, method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) =>
    h.call(method, url, { token: p.token, ...(body === undefined ? {} : { body }) });
  const pair = async () => {
    const a = await person();
    const b = await person();
    const [x, y] = [a.userId, b.userId].sort();
    await h.pool.query('INSERT INTO matches (user_a, user_b) VALUES ($1, $2)', [x, y]);
    const conv = await call(a, 'POST', '/v1/conversations', { userId: b.userId });
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    await sub.subscribe(`rt:u:${a.userId}`, `rt:u:${b.userId}`);
    return { a, b, conversationId: conv.body.id as string };
  };
  const ring = (p: Person, conversationId: string, kind: 'audio' | 'video' = 'video') =>
    call(p, 'POST', '/v1/calls', { conversationId, kind });
  const eventsFor = (p: Person, type: string) =>
    events
      .filter((e) => e.channel === `rt:u:${p.userId}` && e.event.type === type)
      .map((e) => e.event.data as Json);
  const settle = () => new Promise((r) => setTimeout(r, 150));

  beforeAll(async () => {
    h = await createHarness('calls', {
      RTC_PROVIDER: 'agora',
      AGORA_APP_ID: APP_ID,
      AGORA_APP_CERTIFICATE: CERT,
      RTC_TOKEN_TTL_SECONDS: '600',
    });
    await h.setFlag('messaging.enabled', true);
    // Compliance review "done" for Pakistan only (the harness registers PK profiles).
    await h.pool.query(
      `UPDATE app_settings SET value = '["PK"]' WHERE key = 'calls.allowedCountries'`,
    );
    await h.pool.query('UPDATE app_settings SET value = $1 WHERE key = $2', [
      '[50, 100]',
      'calls.alertPercents',
    ]);
    sub = h.redis.duplicate();
    sub.on('message', (channel, message) =>
      events.push({ channel, event: JSON.parse(message) as Json }),
    );
  }, 60_000);

  afterAll(async () => {
    await sub?.quit();
    await h?.close();
  });

  it('stays off until the call flags are on', async () => {
    const { a, conversationId } = await pair();
    const avail = await call(a, 'GET', '/v1/calls/availability');
    expect(avail.body).toEqual({ audio: false, video: false, reason: 'disabled' });
    const res = await ring(a, conversationId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('calls.audio', true);
    await h.setFlag('calls.video', true);
    expect((await call(a, 'GET', '/v1/calls/availability')).body).toEqual({
      audio: true,
      video: true,
      reason: null,
    });
  });

  it('only rings people you may talk to, in reviewed countries', async () => {
    const { a, b, conversationId } = await pair();
    const outsider = await person();
    expect((await ring(outsider, conversationId)).status).toBe(404);

    await h.pool.query(`UPDATE profiles SET country_code = 'US' WHERE user_id = $1`, [b.userId]);
    const region = await ring(a, conversationId);
    expect(region.status).toBe(403);
    expect(region.body.error.code).toBe('CALLS_NOT_AVAILABLE_IN_REGION');
    expect((await call(b, 'GET', '/v1/calls/availability')).body.reason).toBe('region');
    await h.pool.query(`UPDATE profiles SET country_code = 'PK' WHERE user_id = $1`, [b.userId]);

    // A sign-in from an unreviewed country also blocks calling.
    await h.pool.query(`UPDATE user_devices SET last_country = 'DE' WHERE user_id = $1`, [
      a.userId,
    ]);
    expect((await ring(a, conversationId)).status).toBe(403);
    await h.pool.query(`UPDATE user_devices SET last_country = NULL WHERE user_id = $1`, [
      a.userId,
    ]);

    await h.pool.query(
      'UPDATE matches SET unmatched_at = now() WHERE user_a = LEAST($1::uuid, $2::uuid)',
      [a.userId, b.userId],
    );
    const unmatched = await ring(a, conversationId);
    expect(unmatched.status).toBe(403);
    expect(unmatched.body.error.code).toBe('CANNOT_CALL');
  });

  it('rings, needs the callee to accept, signs short-lived tokens and records usage', async () => {
    const { a, b, conversationId } = await pair();
    const started = await ring(a, conversationId, 'video');
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const join = started.body;
    expect(join.call).toMatchObject({
      status: 'ringing',
      direction: 'outgoing',
      peerId: b.userId,
      kind: 'video',
    });
    expect(join.rtc.appId).toBe(APP_ID);
    expect(join.rtc.channel).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(JSON.stringify(join)).not.toContain(CERT);

    const token = new AccessToken2();
    expect(token.from_string(join.rtc.token)).toBe(true);
    expect(token.verifySignature(CERT)).toBe(true);
    expect(token.verifySignature('f'.repeat(32))).toBe(false);
    expect(token.expire).toBe(600);
    expect(token.services[0]?.__channel_name.toString()).toBe(join.rtc.channel);
    expect(token.services[0]?.__uid.toString()).toBe(String(join.rtc.uid));

    await settle();
    const incoming = eventsFor(b, 'call.incoming');
    expect(incoming.at(-1)).toMatchObject({
      id: join.call.id,
      direction: 'incoming',
      peerId: a.userId,
    });
    const outbox = await h.pool.query(
      `SELECT payload FROM outbox_events WHERE event_type = 'call.ringing' AND aggregate_id = $1`,
      [join.call.id],
    );
    expect(outbox.rows[0]?.payload).toMatchObject({ calleeId: b.userId, kind: 'video' });

    // Consent: only the callee can accept; nobody can ring twice.
    expect((await call(a, 'POST', `/v1/calls/${join.call.id}/accept`)).status).toBe(404);
    const again = await ring(a, conversationId);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_IN_CALL');
    const third = await pair();
    await h.pool.query(
      'INSERT INTO matches (user_a, user_b) VALUES (LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid))',
      [third.a.userId, b.userId],
    );
    const conv3 = await call(third.a, 'POST', '/v1/conversations', { userId: b.userId });
    const busy = await ring(third.a, conv3.body.id as string);
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('USER_BUSY');

    const accepted = await call(b, 'POST', `/v1/calls/${join.call.id}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body.call.status).toBe('accepted');
    expect(accepted.body.rtc.uid).toBe(join.rtc.peerUid);
    expect(accepted.body.rtc.peerUid).toBe(join.rtc.uid);
    expect(accepted.body.rtc.channel).toBe(join.rtc.channel);

    const renewed = await call(a, 'POST', `/v1/calls/${join.call.id}/token`);
    expect(renewed.status).toBe(200);
    expect(renewed.body.rtc.uid).toBe(join.rtc.uid);

    await h.pool.query(
      `UPDATE calls SET created_at = created_at - interval '2 minutes',
                        answered_at = now() - interval '90 seconds' WHERE id = $1`,
      [join.call.id],
    );
    const ended = await call(a, 'POST', `/v1/calls/${join.call.id}/end`, { worstQuality: 4 });
    expect(ended.status).toBe(200);
    expect(ended.body.status).toBe('ended');
    expect(ended.body.durationSeconds).toBeGreaterThanOrEqual(90);
    // Ending twice is harmless; a finished call cannot be renewed.
    expect((await call(b, 'POST', `/v1/calls/${join.call.id}/end`, {})).body.status).toBe('ended');
    expect((await call(a, 'POST', `/v1/calls/${join.call.id}/token`)).status).toBe(409);

    const usage = await h.pool.query(
      `SELECT calls, participant_minutes FROM call_usage_daily WHERE kind = 'video' AND provider = 'agora'`,
    );
    expect(usage.rows[0]).toMatchObject({ calls: 1, participant_minutes: 4 });
    const quality = await h.pool.query('SELECT worst_quality FROM calls WHERE id = $1', [
      join.call.id,
    ]);
    expect(quality.rows[0]?.worst_quality).toBe(4);
    await settle();
    expect(eventsFor(b, 'call.updated').at(-1)).toMatchObject({
      id: join.call.id,
      status: 'ended',
    });
  });

  it('declines, cancels, expires into missed calls and keeps history private', async () => {
    const { a, b, conversationId } = await pair();
    const one = (await ring(a, conversationId, 'audio')).body.call.id as string;
    expect((await call(b, 'POST', `/v1/calls/${one}/end`, {})).body.status).toBe('declined');
    const two = (await ring(a, conversationId, 'audio')).body.call.id as string;
    expect((await call(a, 'POST', `/v1/calls/${two}/end`, {})).body.status).toBe('cancelled');
    const three = (await ring(a, conversationId, 'audio')).body.call.id as string;
    await h.pool.query(`UPDATE calls SET created_at = now() - interval '2 minutes' WHERE id = $1`, [
      three,
    ]);
    const late = await call(b, 'POST', `/v1/calls/${three}/accept`);
    expect(late.status).toBe(410);
    expect((await call(b, 'GET', `/v1/calls/${three}`)).body.status).toBe('missed');

    // Newest first (the expired call was moved back in time above).
    const history = await call(b, 'GET', '/v1/calls');
    expect(history.body.items.map((c: Json) => c.id)).toEqual([two, one, three]);
    expect(history.body.items[0].peer.userId).toBe(a.userId);
    const missed = await call(b, 'GET', '/v1/calls?missed=true');
    expect(missed.body.items.map((c: Json) => c.id)).toEqual([two, three]);
    const paged = await call(b, 'GET', '/v1/calls?limit=2');
    expect(paged.body.nextCursor).toBeTruthy();
    const next = await call(b, 'GET', `/v1/calls?limit=2&cursor=${paged.body.nextCursor}`);
    expect(next.body.items.map((c: Json) => c.id)).toEqual([three]);

    const stranger = await person();
    expect((await call(stranger, 'GET', `/v1/calls/${one}`)).status).toBe(404);
    expect((await call(b, 'DELETE', `/v1/calls/${one}`)).status).toBe(204);
    expect((await call(b, 'GET', '/v1/calls')).body.items).toHaveLength(2);
    expect((await call(a, 'GET', '/v1/calls')).body.items).toHaveLength(3);
  });

  it('ends a live call immediately when either person blocks the other', async () => {
    const { a, b, conversationId } = await pair();
    const id = (await ring(a, conversationId)).body.call.id as string;
    expect((await call(b, 'POST', `/v1/calls/${id}/accept`)).status).toBe(200);
    expect((await call(b, 'POST', '/v1/blocks', { userId: a.userId })).status).toBe(204);
    const after = await call(a, 'GET', `/v1/calls/${id}`);
    expect(after.body).toMatchObject({ status: 'ended', endReason: 'blocked' });
    await settle();
    expect(eventsFor(a, 'call.updated').at(-1)).toMatchObject({ id, status: 'ended' });
    expect((await call(a, 'POST', `/v1/calls/${id}/token`)).status).toBe(409);
    expect((await ring(a, conversationId)).status).toBe(403);
  });

  it('reports a call once, optionally blocking', async () => {
    const { a, b, conversationId } = await pair();
    const id = (await ring(a, conversationId)).body.call.id as string;
    const report = await call(b, 'POST', `/v1/calls/${id}/report`, {
      reason: 'harassment',
      alsoBlock: true,
    });
    expect(report.status, JSON.stringify(report.body)).toBe(201);
    expect((await call(b, 'POST', `/v1/calls/${id}/report`, { reason: 'harassment' })).status).toBe(
      409,
    );
    const row = await h.pool.query(
      `SELECT reported_id, context FROM user_reports WHERE call_id = $1`,
      [id],
    );
    expect(row.rows[0]).toMatchObject({ reported_id: a.userId, context: 'call' });
    expect((await call(a, 'GET', `/v1/calls/${id}`)).body.status).toBe('cancelled');
  });

  it('limits calls to the same person per hour', async () => {
    const { a, conversationId } = await pair();
    for (let i = 0; i < 6; i += 1) {
      const res = await ring(a, conversationId, 'audio');
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await call(a, 'POST', `/v1/calls/${res.body.call.id as string}/end`, {});
    }
    const limited = await ring(a, conversationId, 'audio');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('CALL_RATE_LIMITED');
  });
});
