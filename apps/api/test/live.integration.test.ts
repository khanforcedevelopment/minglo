import { createRequire } from 'node:module';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LiveConfigService } from '../src/live/settings';
import { type Harness, type Json, createHarness } from './harness';

const require = createRequire(`${process.cwd()}/`);
const { AccessToken2 } = require('agora-token/src/AccessToken2') as {
  AccessToken2: new () => {
    from_string(token: string): boolean;
    services: { __channel_name: Buffer; __uid: Buffer; __privileges: Record<number, number> }[];
  };
};

const APP_ID = 'b'.repeat(32);
const CERT = 'fedcba9876543210fedcba9876543210';
/** Agora privilege ids: 1 join channel, 2 publish audio, 3 publish video. */
const PUBLISH_AUDIO = 2;

/**
 * Minglo Live against real Postgres and Redis: flag, region and host
 * eligibility gates, going live, discovery tabs, joining with viewer or
 * publisher tokens, comments and hearts on the room channel, guests,
 * host moderation, blocks, reports with escalation, and capacity limits.
 */
describe('live (integration)', () => {
  let h: Harness;
  let sub: Redis;
  const events: { channel: string; event: Json }[] = [];

  interface Person {
    userId: string;
    token: string;
  }

  const person = async (): Promise<Person> => h.register({} as never);
  const call = (
    p: Person,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
  ) => h.call(method, url, { token: p.token, ...(body === undefined ? {} : { body }) });
  const goLive = (p: Person, title = 'Evening chat') =>
    call(p, 'POST', '/v1/live', { title, acceptRules: true });
  const roomEvents = (streamId: string, type: string) =>
    events
      .filter((e) => e.channel === `rt:live:${streamId}` && e.event.type === type)
      .map((e) => e.event.data as Json);
  const userEvents = (p: Person, type: string) =>
    events
      .filter((e) => e.channel === `rt:u:${p.userId}` && e.event.type === type)
      .map((e) => e.event.data as Json);
  const settle = () => new Promise((r) => setTimeout(r, 150));
  const setting = async (key: string, value: unknown) => {
    await h.pool.query('UPDATE app_settings SET value = $1 WHERE key = $2', [
      JSON.stringify(value),
      key,
    ]);
    h.app.get(LiveConfigService).invalidate();
  };
  const decode = (token: string) => {
    const t = new AccessToken2();
    expect(t.from_string(token)).toBe(true);
    return t.services[0]!;
  };

  /** A host who passes the eligibility rules, live with one stream. */
  const liveHost = async () => {
    const host = await person();
    const res = await goLive(host);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await sub.subscribe(`rt:live:${res.body.stream.id}`, `rt:u:${host.userId}`);
    return { host, join: res.body, streamId: res.body.stream.id as string };
  };
  const viewer = async (streamId: string) => {
    const v = await person();
    await sub.subscribe(`rt:u:${v.userId}`);
    const res = await call(v, 'POST', `/v1/live/${streamId}/join`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { v, join: res.body };
  };

  beforeAll(async () => {
    h = await createHarness('live', {
      RTC_PROVIDER: 'agora',
      AGORA_APP_ID: APP_ID,
      AGORA_APP_CERTIFICATE: CERT,
      RTC_TOKEN_TTL_SECONDS: '3600',
    });
    sub = h.redis.duplicate();
    sub.on('message', (channel, message) =>
      events.push({ channel, event: JSON.parse(message) as Json }),
    );
  }, 60_000);

  afterAll(async () => {
    await sub?.quit();
    await h?.close();
  });

  it('stays off until the flag is on, the country is reviewed and the host is eligible', async () => {
    const p = await person();
    expect((await call(p, 'GET', '/v1/live/availability')).body).toEqual({
      watch: false,
      host: false,
      reason: 'disabled',
    });
    expect((await goLive(p)).body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('live.enabled', true);

    // No country has passed review yet: nobody can watch or host.
    expect((await call(p, 'GET', '/v1/live/availability')).body.reason).toBe('region');
    expect((await call(p, 'GET', '/v1/live')).body.error.code).toBe('LIVE_NOT_AVAILABLE_IN_REGION');
    await setting('live.allowedCountries', ['PK']);

    // Hosts must be verified and past the minimum account age by default.
    expect((await call(p, 'GET', '/v1/live/availability')).body).toEqual({
      watch: true,
      host: false,
      reason: 'verification',
    });
    expect((await goLive(p)).body.error.code).toBe('LIVE_VERIFICATION_REQUIRED');
    await setting('live.hostRequiresVerification', false);
    expect((await goLive(p)).body.error.code).toBe('LIVE_ACCOUNT_TOO_NEW');
    await setting('live.hostMinAccountDays', 0);

    // The safety rules must be accepted and titles cannot carry contact details.
    expect((await call(p, 'POST', '/v1/live', { title: 'Hi', acceptRules: false })).status).toBe(
      400,
    );
    expect((await goLive(p, 'Call me on +92 300 1234567')).body.error.code).toBe(
      'CONTACT_INFO_NOT_ALLOWED',
    );
    expect((await call(p, 'GET', '/v1/live/availability')).body).toEqual({
      watch: true,
      host: true,
      reason: null,
    });
  });

  it('goes live with a publisher token, once per host, and is found in discovery', async () => {
    const { host, join, streamId } = await liveHost();
    expect(join).toMatchObject({
      role: 'host',
      muted: false,
      stream: { status: 'live', countryCode: 'PK', title: 'Evening chat' },
      rtc: { provider: 'agora', appId: APP_ID, publisher: true },
    });
    const svc = decode(join.rtc.token);
    expect(svc.__channel_name.toString()).toBe(join.rtc.channel);
    expect(svc.__uid.toString()).toBe(String(join.rtc.uid));
    expect(svc.__privileges[PUBLISH_AUDIO]).toBeGreaterThan(0);

    expect((await goLive(host)).body.error.code).toBe('ALREADY_LIVE');

    const watcher = await person();
    const popular = await call(watcher, 'GET', '/v1/live');
    expect(popular.body.items.map((s: Json) => s.id)).toContain(streamId);
    const nearby = await call(watcher, 'GET', '/v1/live?tab=nearby');
    expect(nearby.body.items.map((s: Json) => s.id)).toContain(streamId);
    const otherCountry = await call(watcher, 'GET', '/v1/live?country=AE');
    expect(otherCountry.body.items).toEqual([]);
    const following = await call(watcher, 'GET', '/v1/live?tab=following');
    expect(following.body.items.map((s: Json) => s.id)).not.toContain(streamId);
    expect((await call(watcher, 'PUT', `/v1/live/${streamId}/follow`)).status).toBe(204);
    const followed = await call(watcher, 'GET', '/v1/live?tab=following');
    expect(followed.body.items[0]).toMatchObject({ id: streamId, following: true });

    // Paging through "new" never repeats a stream.
    const others = await Promise.all([liveHost(), liveHost()]);
    const page1 = await call(watcher, 'GET', '/v1/live?tab=new&limit=2');
    expect(page1.body.items).toHaveLength(2);
    const page2 = await call(
      watcher,
      'GET',
      `/v1/live?tab=new&limit=2&cursor=${page1.body.nextCursor}`,
    );
    const ids = [...page1.body.items, ...page2.body.items].map((s: Json) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const o of others) await call(o.host, 'POST', `/v1/live/${o.streamId}/end`);
    await call(host, 'POST', `/v1/live/${streamId}/end`);
  });

  it('lets viewers watch with subscriber tokens, counts them, and carries comments and hearts', async () => {
    const { host, streamId } = await liveHost();
    const { v, join } = await viewer(streamId);
    expect(join).toMatchObject({ role: 'viewer', rtc: { publisher: false } });
    const svc = decode(join.rtc.token);
    expect(svc.__privileges[PUBLISH_AUDIO]).toBeUndefined();
    expect(Date.parse(join.rtc.expiresAt) - Date.now()).toBeLessThanOrEqual(600_000);
    expect(await h.redis.sismember(`rt:live:members:${streamId}`, v.userId)).toBe(1);

    const beat = await call(host, 'POST', `/v1/live/${streamId}/heartbeat`);
    expect(beat.body).toMatchObject({ viewerCount: 1, status: 'live' });

    const c = await call(v, 'POST', `/v1/live/${streamId}/comments`, { body: 'Hello from Lahore' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(
      (await call(v, 'POST', `/v1/live/${streamId}/comments`, { body: 'add me on insta @me_123' }))
        .body.error.code,
    ).toBe('CONTACT_INFO_NOT_ALLOWED');
    expect((await call(v, 'POST', `/v1/live/${streamId}/likes`, { count: 12 })).status).toBe(204);
    await settle();
    expect(roomEvents(streamId, 'live.comment')[0]).toMatchObject({ body: 'Hello from Lahore' });
    expect(roomEvents(streamId, 'live.likes')[0]).toMatchObject({ count: 12 });
    expect(roomEvents(streamId, 'live.stats')[0]).toMatchObject({ viewerCount: 1 });

    const list = await call(host, 'GET', `/v1/live/${streamId}/comments`);
    expect(list.body.items[0]).toMatchObject({
      body: 'Hello from Lahore',
      user: { userId: v.userId },
    });
    expect((await call(host, 'DELETE', `/v1/live/${streamId}/comments/${c.body.id}`)).status).toBe(
      204,
    );
    expect((await call(host, 'GET', `/v1/live/${streamId}/comments`)).body.items).toEqual([]);

    // Comments off: viewers cannot comment, the host still can.
    await call(host, 'PATCH', `/v1/live/${streamId}`, { commentsEnabled: false });
    expect(
      (await call(v, 'POST', `/v1/live/${streamId}/comments`, { body: 'hi' })).body.error.code,
    ).toBe('LIVE_COMMENTS_OFF');
    expect(
      (await call(host, 'POST', `/v1/live/${streamId}/comments`, { body: 'Welcome' })).status,
    ).toBe(201);
    await call(host, 'PATCH', `/v1/live/${streamId}`, { commentsEnabled: true });

    // Only people in the room can comment.
    const outsider = await person();
    expect(
      (await call(outsider, 'POST', `/v1/live/${streamId}/comments`, { body: 'hi' })).body.error
        .code,
    ).toBe('LIVE_NOT_JOINED');

    // Viewers leave; the host ends; everyone hears about it and Redis state is gone.
    expect((await call(v, 'POST', `/v1/live/${streamId}/leave`)).status).toBe(204);
    const ended = await call(host, 'POST', `/v1/live/${streamId}/end`);
    expect(ended.body).toMatchObject({ status: 'ended', endReason: 'host_ended' });
    await settle();
    expect(roomEvents(streamId, 'live.ended')[0]).toMatchObject({ status: 'ended' });
    expect(await h.redis.exists(`rt:live:members:${streamId}`)).toBe(0);
    expect((await call(v, 'POST', `/v1/live/${streamId}/join`)).body.error.code).toBe('LIVE_ENDED');
  });

  it('brings guests on screen with the host’s consent, up to the seat limit', async () => {
    await setting('live.maxGuests', 1);
    const { host, streamId } = await liveHost();
    const { v: g1 } = await viewer(streamId);
    const { v: g2 } = await viewer(streamId);

    const r1 = await call(g1, 'POST', `/v1/live/${streamId}/guests`);
    expect(r1.status).toBe(201);
    expect((await call(g1, 'POST', `/v1/live/${streamId}/guests`)).body.error.code).toBe(
      'GUEST_REQUEST_EXISTS',
    );
    const r2 = await call(g2, 'POST', `/v1/live/${streamId}/guests`);
    expect((await call(g1, 'GET', `/v1/live/${streamId}/guests/requests`)).body.error.code).toBe(
      'LIVE_HOST_ONLY',
    );
    const pending = await call(host, 'GET', `/v1/live/${streamId}/guests/requests`);
    expect(pending.body.map((r: Json) => r.user.userId)).toEqual([g1.userId, g2.userId]);

    const accepted = await call(
      host,
      'POST',
      `/v1/live/${streamId}/guests/requests/${r1.body.id}`,
      { accept: true },
    );
    expect(accepted.body.status).toBe('accepted');
    const full = await call(host, 'POST', `/v1/live/${streamId}/guests/requests/${r2.body.id}`, {
      accept: true,
    });
    expect(full.body.error.code).toBe('GUEST_SEATS_FULL');

    // The guest now gets a publisher token; everyone sees the new guest.
    const guestJoin = await call(g1, 'POST', `/v1/live/${streamId}/token`);
    expect(guestJoin.body).toMatchObject({ role: 'guest', rtc: { publisher: true } });
    await settle();
    expect(userEvents(host, 'live.guestRequest')).toHaveLength(2);
    expect(userEvents(g1, 'live.guestDecision')[0]).toMatchObject({ status: 'accepted' });
    expect(roomEvents(streamId, 'live.guests').at(-1)?.guests).toHaveLength(1);

    // The host takes the guest off screen; they keep watching as a viewer.
    expect((await call(host, 'DELETE', `/v1/live/${streamId}/guests/${g1.userId}`)).status).toBe(
      204,
    );
    expect((await call(g1, 'POST', `/v1/live/${streamId}/token`)).body.role).toBe('viewer');
    await settle();
    expect(userEvents(g1, 'live.moderated')[0]).toMatchObject({ action: 'remove_guest' });
    await call(host, 'POST', `/v1/live/${streamId}/end`);
  });

  it('lets the host mute and remove viewers; removed viewers cannot come back', async () => {
    const { host, streamId } = await liveHost();
    const { v } = await viewer(streamId);
    const seen = await call(host, 'GET', `/v1/live/${streamId}/viewers`);
    expect(seen.body).toEqual([expect.objectContaining({ userId: v.userId, muted: false })]);

    await call(host, 'POST', `/v1/live/${streamId}/moderate`, { action: 'mute', userId: v.userId });
    expect(
      (await call(v, 'POST', `/v1/live/${streamId}/comments`, { body: 'hello' })).body.error.code,
    ).toBe('LIVE_MUTED');
    await call(host, 'POST', `/v1/live/${streamId}/moderate`, {
      action: 'unmute',
      userId: v.userId,
    });
    expect((await call(v, 'POST', `/v1/live/${streamId}/comments`, { body: 'hello' })).status).toBe(
      201,
    );

    await call(host, 'POST', `/v1/live/${streamId}/moderate`, {
      action: 'remove',
      userId: v.userId,
    });
    expect((await call(v, 'POST', `/v1/live/${streamId}/join`)).status).toBe(404);
    expect((await call(v, 'POST', `/v1/live/${streamId}/token`)).status).toBe(404);
    expect(await h.redis.sismember(`rt:live:members:${streamId}`, v.userId)).toBe(0);
    const list = await call(v, 'GET', '/v1/live');
    expect(list.body.items.map((s: Json) => s.id)).not.toContain(streamId);
    await settle();
    expect(roomEvents(streamId, 'live.kick')[0]).toMatchObject({ userId: v.userId });
    const actions = await h.pool.query<{ action: string }>(
      'SELECT action FROM live_moderation_actions WHERE stream_id = $1 ORDER BY created_at',
      [streamId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual(['mute', 'unmute', 'remove']);

    // Only the host moderates.
    const { v: other } = await viewer(streamId);
    const denied = await call(other, 'POST', `/v1/live/${streamId}/moderate`, {
      action: 'mute',
      userId: host.userId,
    });
    expect(denied.body.error.code).toBe('LIVE_HOST_ONLY');
    await call(host, 'POST', `/v1/live/${streamId}/end`);
  });

  it('hides streams across a block and takes the blocked person out of the room', async () => {
    const { host, streamId } = await liveHost();
    const { v } = await viewer(streamId);
    expect((await call(host, 'POST', '/v1/blocks', { userId: v.userId })).status).toBe(204);
    await settle();
    expect(userEvents(v, 'live.moderated').at(-1)).toMatchObject({ streamId, action: 'remove' });
    expect(await h.redis.sismember(`rt:live:members:${streamId}`, v.userId)).toBe(0);
    expect((await call(v, 'POST', `/v1/live/${streamId}/join`)).status).toBe(404);
    expect((await call(v, 'GET', `/v1/live/${streamId}`)).status).toBe(404);
    await call(host, 'POST', `/v1/live/${streamId}/end`);
  });

  it('escalates a stream after enough reports, once', async () => {
    await setting('live.reportsToEscalate', 2);
    const { host, streamId } = await liveHost();
    const reporters = await Promise.all([person(), person(), person()]);
    for (const r of reporters) {
      const res = await call(r, 'POST', `/v1/live/${streamId}/report`, {
        reason: 'inappropriate_content',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    expect(
      (await call(reporters[0]!, 'POST', `/v1/live/${streamId}/report`, { reason: 'spam_scam' }))
        .body.error.code,
    ).toBe('ALREADY_REPORTED');
    expect(
      (await call(host, 'POST', `/v1/live/${streamId}/report`, { reason: 'spam_scam' })).status,
    ).toBe(404);
    const stream = await h.pool.query<{ flagged_at: Date | null }>(
      'SELECT flagged_at FROM live_streams WHERE id = $1',
      [streamId],
    );
    expect(stream.rows[0]?.flagged_at).toBeTruthy();
    const outbox = await h.pool.query<{ payload: Json }>(
      `SELECT payload FROM outbox_events WHERE event_type = 'live.escalated' AND aggregate_id = $1`,
      [streamId],
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0]!.payload).toMatchObject({ hostId: host.userId, reports: 2 });
    await call(host, 'POST', `/v1/live/${streamId}/end`);
  });

  it('refuses new streams at capacity and when the monthly budget is used up', async () => {
    await h.pool.query(
      `UPDATE live_streams SET status = 'ended', ended_at = now() WHERE status = 'live'`,
    );
    await setting('live.maxConcurrentStreams', 1);
    const { host, streamId } = await liveHost();
    const second = await person();
    const busy = await goLive(second);
    expect(busy.status).toBe(503);
    expect(busy.body.error.code).toBe('LIVE_AT_CAPACITY');
    await call(host, 'POST', `/v1/live/${streamId}/end`);
    await setting('live.maxConcurrentStreams', 50);

    await setting('live.monthlyBudgetMinutes', 100);
    await h.pool.query(
      `INSERT INTO live_usage_daily (day, provider, streams, broadcaster_minutes, viewer_minutes)
       VALUES (current_date, 'agora', 1, 40, 60)
       ON CONFLICT (day, provider) DO UPDATE SET broadcaster_minutes = 40, viewer_minutes = 60`,
    );
    const budget = await goLive(second);
    expect(budget.body.error.code).toBe('LIVE_BUDGET_REACHED');
    expect((await call(second, 'GET', '/v1/live/availability')).body.reason).toBe('budget');
    await setting('live.monthlyBudgetMinutes', 0);
  });
});
