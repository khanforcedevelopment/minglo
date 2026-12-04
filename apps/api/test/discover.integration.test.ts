import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MatchSettingsService } from '../src/match/settings.service';
import { type Harness, type Json, createHarness } from './harness';

/**
 * Minglo Discover against real Postgres + PostGIS and Redis: sections, modes,
 * filters, sorting, pagination, cache, search, visitors, follows, favourites,
 * friend requests, message requests and privacy rules.
 */
describe('discover (integration)', () => {
  let h: Harness;

  const ISLAMABAD = { latitude: 33.69, longitude: 73.05 };
  const NEAR = { latitude: 33.72, longitude: 73.07 }; // ~4 km
  const MID = { latitude: 33.6, longitude: 73.1 }; // ~11 km
  const DUBAI = { latitude: 25.2, longitude: 55.27 };

  interface Person {
    userId: string;
    token: string;
  }

  const person = async (
    opts: {
      name?: string;
      gender?: 'woman' | 'man';
      interestedIn?: 'women' | 'men' | 'everyone';
      at?: { latitude: number; longitude: number } | null;
      country?: string;
      photo?: boolean;
    } = {},
  ): Promise<Person> => {
    const p = await h.register({
      gender: opts.gender ?? 'man',
      dateOfBirth: '1994-04-04',
      preferences: {
        interestedIn: opts.interestedIn ?? 'women',
        ageMin: 21,
        ageMax: 45,
        maxDistanceKm: 50,
      },
    } as never);
    if (opts.name) {
      await h.pool.query('UPDATE profiles SET display_name = $2 WHERE user_id = $1', [
        p.userId,
        opts.name,
      ]);
    }
    if (opts.at !== null) {
      const loc = await h.call('PUT', '/v1/profiles/me/location', {
        token: p.token,
        body: { ...(opts.at ?? NEAR), countryCode: opts.country ?? 'PK', city: 'Islamabad' },
      });
      expect(loc.status, JSON.stringify(loc.body)).toBe(200);
    }
    if (opts.country) {
      await h.pool.query('UPDATE profiles SET country_code = $2 WHERE user_id = $1', [
        p.userId,
        opts.country,
      ]);
    }
    if (opts.photo !== false) {
      const id = randomUUID();
      await h.pool.query(
        `INSERT INTO profile_photos (id, user_id, position, object_key, thumb_key, width, height,
                                     content_hash, moderation_status)
         VALUES ($1, $2, 0, $3, $4, 1080, 1350, $5, 'approved')`,
        [id, p.userId, `photos/${p.userId}/${id}.jpg`, `photos/${p.userId}/${id}_thumb.jpg`, id],
      );
    }
    return p;
  };

  const viewer = () => person({ gender: 'woman', interestedIn: 'men', at: ISLAMABAD });
  const ids = (res: { body: Json }) =>
    (res.body.items as { userId: string }[]).map((i) => i.userId);
  const feed = (p: Person, query = '') => h.call('GET', `/v1/discover${query}`, { token: p.token });
  const call = (
    p: Person,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
  ) => h.call(method, url, { token: p.token, ...(body === undefined ? {} : { body }) });

  beforeAll(async () => {
    h = await createHarness('discover');
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it('is off until the discover.enabled flag is switched on', async () => {
    const v = await viewer();
    const res = await feed(v);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('discover.enabled', true);
    expect((await feed(v)).status).toBe(200);
  });

  it('nearby sorts by distance, respects privacy and caches pages', async () => {
    const v = await viewer();
    const near = await person({ at: NEAR });
    const mid = await person({ at: MID });
    const hidden = await person({ at: NEAR });
    await h.pool.query('UPDATE user_preferences SET show_in_discovery = false WHERE user_id = $1', [
      hidden.userId,
    ]);
    const blocked = await person({ at: NEAR });
    expect((await call(v, 'POST', '/v1/blocks', { userId: blocked.userId })).status).toBe(204);
    const incognito = await person({ at: NEAR });
    await h.pool.query('UPDATE user_preferences SET incognito = true WHERE user_id = $1', [
      incognito.userId,
    ]);
    const noPhoto = await person({ at: NEAR, photo: false });
    const friendsOnly = await person({ at: NEAR });
    await h.pool.query(`INSERT INTO discover_settings (user_id, mode) VALUES ($1, 'friendship')`, [
      friendsOnly.userId,
    ]);

    const res = await feed(v, '?section=nearby&limit=30');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const shown = ids(res);
    expect(shown.indexOf(near.userId)).toBeGreaterThanOrEqual(0);
    expect(shown.indexOf(near.userId)).toBeLessThan(shown.indexOf(mid.userId));
    for (const p of [hidden, blocked, incognito, noPhoto, friendsOnly])
      expect(shown).not.toContain(p.userId);
    const card = (res.body.items as Json[]).find((c) => c.userId === near.userId)!;
    expect(card.distance).toEqual({ bucketKm: 4, label: '~4 km' });

    // Friendship mode shows the friends-only member; dating mode did not.
    expect(ids(await feed(v, '?section=nearby&mode=friendship&limit=30'))).toContain(
      friendsOnly.userId,
    );

    // Incognito members appear once they reach out (here: following the viewer).
    expect((await call(incognito, 'PUT', `/v1/discover/following/${v.userId}`)).status).toBe(204);
    const again = await feed(v, '?section=nearby&limit=30&sort=distance');
    expect(ids(again)).toContain(incognito.userId);

    // The id list is cached, but profiles are re-checked: a new block hides at once.
    expect((await call(near, 'POST', '/v1/blocks', { userId: v.userId })).status).toBe(204);
    expect(ids(await feed(v, '?section=nearby&limit=30'))).not.toContain(near.userId);

    // No saved location: nearby asks for one.
    const nowhere = await person({ gender: 'woman', interestedIn: 'men', at: null });
    const nl = await feed(nowhere, '?section=nearby');
    expect(nl.body).toMatchObject({ items: [], needsLocation: true });
  });

  it('paginates without duplicates and filters by country, age and online', async () => {
    const v = await person({ gender: 'woman', interestedIn: 'men', at: DUBAI, country: 'AE' });
    const group: Person[] = [];
    for (let i = 0; i < 7; i++) group.push(await person({ at: DUBAI, country: 'AE' }));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await feed(
        v,
        `?section=worldwide&countryCodes=AE&limit=3${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      seen.push(...ids(res));
      cursor = res.body.nextCursor as string | null;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    for (const p of group) expect(seen).toContain(p.userId);

    await h.pool.query(
      `UPDATE users SET last_active_at = now() - interval '2 hours' WHERE id = $1`,
      [group[0]!.userId],
    );
    const online = ids(await feed(v, '?section=online&countryCodes=AE&limit=30'));
    expect(online).not.toContain(group[0]!.userId);
    expect(online).toContain(group[1]!.userId);

    const old = ids(
      await feed(v, '?section=worldwide&countryCodes=AE&ageMin=40&ageMax=45&limit=30'),
    );
    expect(old).toEqual([]);

    const newest = ids(await feed(v, '?section=new&countryCodes=AE&limit=30'));
    expect(newest[0]).toBe(group[6]!.userId);

    const bad = await feed(
      v,
      `?section=new&cursor=${Buffer.from('{"k":1}').toString('base64url')}`,
    );
    expect(bad.status).toBe(400);
  });

  it('for you ranks shared interests higher, and search finds by name', async () => {
    const v = await viewer();
    const slugs = (
      await h.pool.query<{ slug: string; id: number }>(
        'SELECT id, slug FROM interests ORDER BY id LIMIT 3',
      )
    ).rows;
    const shared = await person({ name: 'Zubair Qadri' });
    const other = await person({ name: 'Zubair Khan' });
    for (const s of slugs) {
      await h.pool.query(
        'INSERT INTO user_interests (user_id, interest_id) VALUES ($1, $3), ($2, $3)',
        [v.userId, shared.userId, s.id],
      );
    }
    const res = await feed(v, '?section=for_you&limit=30');
    const order = ids(res);
    expect(order.indexOf(shared.userId)).toBeLessThan(order.indexOf(other.userId));
    const card = (res.body.items as Json[]).find((c) => c.userId === shared.userId)!;
    expect(card.sharedInterests).toHaveLength(3);

    const found = await call(v, 'GET', '/v1/discover/search?q=zubair');
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    expect(ids(found)).toEqual(expect.arrayContaining([shared.userId, other.userId]));
    expect(ids(await call(v, 'GET', `/v1/discover/search?q=${slugs[0]!.slug}`))).toContain(
      shared.userId,
    );
    expect((await call(v, 'GET', '/v1/discover/search?q=a')).status).toBe(400);
  });

  it('records visitors with privacy and plan limits', async () => {
    const owner = await viewer();
    const visitors: Person[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await person();
      visitors.push(p);
      expect((await call(p, 'GET', `/v1/profiles/${owner.userId}`)).status).toBe(200);
    }
    const shy = await person();
    await call(shy, 'PUT', '/v1/discover/settings', { shareVisits: false });
    await call(shy, 'GET', `/v1/profiles/${owner.userId}`);
    const sneaky = await person();
    await h.pool.query('UPDATE user_preferences SET incognito = true WHERE user_id = $1', [
      sneaky.userId,
    ]);
    await call(sneaky, 'GET', `/v1/profiles/${owner.userId}`);

    const free = await call(owner, 'GET', '/v1/discover/visitors');
    expect(free.body).toMatchObject({ total: 5, locked: 2, sharing: true });
    expect(ids(free)).toEqual([visitors[4]!.userId, visitors[3]!.userId, visitors[2]!.userId]);

    await h.pool.query(
      `INSERT INTO membership_grants (user_id, tier, source) VALUES ($1, 'plus', 'admin')`,
      [owner.userId],
    );
    const plus = await call(owner, 'GET', '/v1/discover/visitors');
    expect(plus.body).toMatchObject({ total: 5, locked: 0 });
    expect(ids(plus)).toHaveLength(5);

    // Hiding your own visits also hides your visitors.
    await call(owner, 'PUT', '/v1/discover/settings', { shareVisits: false });
    expect((await call(owner, 'GET', '/v1/discover/visitors')).body).toMatchObject({
      total: 0,
      sharing: false,
    });
  });

  it('follows, favourites and friendships', async () => {
    const a = await viewer();
    const b = await person();
    expect((await call(a, 'PUT', `/v1/discover/following/${b.userId}`)).status).toBe(204);
    expect((await call(a, 'PUT', `/v1/discover/following/${b.userId}`)).status).toBe(204); // idempotent
    expect((await call(a, 'PUT', `/v1/discover/favourites/${b.userId}`)).status).toBe(204);
    expect(ids(await call(a, 'GET', '/v1/discover/following'))).toEqual([b.userId]);
    expect(ids(await call(b, 'GET', '/v1/discover/followers'))).toEqual([a.userId]);
    expect(ids(await call(a, 'GET', '/v1/discover/favourites'))).toEqual([b.userId]);
    const events = await h.pool.query(
      `SELECT 1 FROM outbox_events WHERE event_type = 'user.followed' AND aggregate_id = $1`,
      [b.userId],
    );
    expect(events.rowCount).toBe(1);

    const sent = await call(a, 'POST', '/v1/friend-requests', { userId: b.userId });
    expect(sent.body).toMatchObject({ status: 'pending' });
    const incoming = await call(b, 'GET', '/v1/friend-requests?box=incoming');
    expect((incoming.body as Json[])[0]).toMatchObject({
      id: sent.body.requestId,
      direction: 'incoming',
    });
    // b sending back accepts a's request.
    const back = await call(b, 'POST', '/v1/friend-requests', { userId: a.userId });
    expect(back.body).toMatchObject({ status: 'accepted', requestId: sent.body.requestId });
    expect(ids(await call(a, 'GET', '/v1/discover/friends'))).toEqual([b.userId]);
    const rel = await call(a, 'GET', `/v1/discover/relationship/${b.userId}`);
    expect(rel.body).toMatchObject({
      following: true,
      favourite: true,
      friendship: 'friends',
      followers: 1,
    });
    expect(
      (await call(a, 'POST', '/v1/friend-requests', { userId: b.userId })).body.error.code,
    ).toBe('ALREADY_FRIENDS');

    // Decline cool-down and "nobody" policy.
    const c = await person();
    const req = await call(a, 'POST', '/v1/friend-requests', { userId: c.userId });
    expect(
      (await call(c, 'POST', `/v1/friend-requests/${req.body.requestId}/decline`)).status,
    ).toBe(204);
    expect(
      (await call(a, 'POST', '/v1/friend-requests', { userId: c.userId })).body.error.code,
    ).toBe('REQUEST_DECLINED_RECENTLY');
    const d = await person();
    await call(d, 'PUT', '/v1/discover/settings', { friendRequests: 'nobody' });
    expect(
      (await call(a, 'POST', '/v1/friend-requests', { userId: d.userId })).body.error.code,
    ).toBe('FRIEND_REQUESTS_OFF');

    // A block removes every connection.
    expect((await call(b, 'POST', '/v1/blocks', { userId: a.userId })).status).toBe(204);
    for (const list of ['following', 'favourites', 'friends']) {
      expect(ids(await call(a, 'GET', `/v1/discover/${list}`))).toEqual([]);
    }
    expect((await call(a, 'PUT', `/v1/discover/following/${b.userId}`)).status).toBe(404);
  });

  it('message requests need consent, respect settings and daily limits', async () => {
    const a = await viewer();
    const b = await person();
    const body = { userId: b.userId, body: 'Hi! Loved your hiking photos.' };
    const sent = await call(a, 'POST', '/v1/message-requests', body);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.remaining).toBe(9);
    expect((await call(a, 'POST', '/v1/message-requests', body)).body.error.code).toBe(
      'REQUEST_EXISTS',
    );
    const inbox = await call(b, 'GET', '/v1/message-requests?box=incoming');
    expect((inbox.body as Json[])[0]).toMatchObject({ body: body.body, direction: 'incoming' });
    expect(
      (await call(a, 'POST', `/v1/message-requests/${sent.body.requestId}/accept`)).status,
    ).toBe(404);
    expect(
      (await call(b, 'POST', `/v1/message-requests/${sent.body.requestId}/accept`)).status,
    ).toBe(204);
    const rel = await call(a, 'GET', `/v1/discover/relationship/${b.userId}`);
    expect(rel.body.messageRequest).toMatchObject({ status: 'accepted', direction: 'outgoing' });
    expect(rel.body.canSendMessageRequest).toBe(false);

    const c = await person();
    expect(
      (
        await call(a, 'POST', '/v1/message-requests', {
          userId: c.userId,
          body: 'add me on whatsapp +92 300 1234567',
        })
      ).body.error.code,
    ).toBe('CONTACT_INFO_NOT_ALLOWED');
    await call(c, 'PUT', '/v1/discover/settings', { messageRequests: 'verified' });
    expect(
      (await call(a, 'POST', '/v1/message-requests', { userId: c.userId, body: 'Hello' })).body
        .error.code,
    ).toBe('VERIFIED_ONLY');
    await call(c, 'PUT', '/v1/discover/settings', { messageRequests: 'nobody' });
    expect(
      (await call(a, 'POST', '/v1/message-requests', { userId: c.userId, body: 'Hello' })).body
        .error.code,
    ).toBe('MESSAGE_REQUESTS_OFF');

    // Daily limit is configurable.
    await h.pool.query(
      `INSERT INTO app_settings (key, value, description, is_public)
       VALUES ('limits.messageRequestsPerDay', '1', 'test', false)
       ON CONFLICT (key) DO UPDATE SET value = '1'`,
    );
    h.app.get(MatchSettingsService).invalidate();
    const e = await person();
    const limited = await call(a, 'POST', '/v1/message-requests', {
      userId: e.userId,
      body: 'Hello',
    });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('MESSAGE_REQUEST_LIMIT_REACHED');
    const stillNone = await h.pool.query('SELECT 1 FROM message_requests WHERE recipient_id = $1', [
      e.userId,
    ]);
    expect(stillNone.rowCount).toBe(0);
  });
});
