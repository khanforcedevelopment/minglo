import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MatchSettingsService } from '../src/match/settings.service';
import { type Harness, type Json, createHarness } from './harness';

/**
 * Minglo Match against real Postgres + PostGIS and Redis: recommendations,
 * mutual matching, quotas, entitlements, rewind, boosts, blocks and reports.
 */
describe('match (integration)', () => {
  let h: Harness;

  // Lahore city centre and points around it.
  const LAHORE = { latitude: 31.55, longitude: 74.34 };
  const NEAR = { latitude: 31.58, longitude: 74.36 }; // ~4 km
  const KARACHI = { latitude: 24.86, longitude: 67.0 }; // ~1000 km

  interface Person {
    userId: string;
    token: string;
  }

  const person = async (
    opts: {
      gender?: 'woman' | 'man';
      interestedIn?: 'women' | 'men' | 'everyone';
      dateOfBirth?: string;
      at?: { latitude: number; longitude: number } | null;
      photo?: boolean;
      languages?: string[];
    } = {},
  ): Promise<Person> => {
    const p = await h.register({
      gender: opts.gender ?? 'man',
      dateOfBirth: opts.dateOfBirth ?? '1993-03-03',
      preferences: {
        interestedIn: opts.interestedIn ?? 'women',
        ageMin: 21,
        ageMax: 40,
        maxDistanceKm: 50,
      },
    } as never);
    if (opts.at !== null) {
      const at = opts.at ?? NEAR;
      const loc = await h.call('PUT', '/v1/profiles/me/location', {
        token: p.token,
        body: { ...at, countryCode: 'PK', city: 'Lahore' },
      });
      expect(loc.status, JSON.stringify(loc.body)).toBe(200);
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
    if (opts.languages) {
      await h.pool.query('UPDATE profiles SET languages = $2 WHERE user_id = $1', [
        p.userId,
        opts.languages,
      ]);
    }
    return p;
  };

  const viewer = () => person({ gender: 'woman', interestedIn: 'men', at: LAHORE });
  const ids = (res: { body: Json }) =>
    (res.body.items as { profile: { userId: string } }[]).map((i) => i.profile.userId);
  const candidates = (p: Person, query = '') =>
    h.call('GET', `/v1/match/candidates${query}`, { token: p.token });
  const swipe = (p: Person, target: Person, action: 'like' | 'pass' | 'super_like') =>
    h.call('POST', '/v1/match/swipes', {
      token: p.token,
      body: { targetId: target.userId, action },
    });
  const grant = (p: Person, tier: 'plus' | 'gold' | 'vip') =>
    h.pool.query(`INSERT INTO membership_grants (user_id, tier, source) VALUES ($1, $2, 'admin')`, [
      p.userId,
      tier,
    ]);

  beforeAll(async () => {
    h = await createHarness('match');
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it('is off until the match.enabled flag is switched on', async () => {
    const v = await viewer();
    const res = await candidates(v);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('match.enabled', true);
    expect((await candidates(v)).status).toBe(200);
  });

  it('recommends only eligible people that fit both sides’ preferences and distance', async () => {
    const v = await viewer();
    const fits = await person();
    const wantsMen = await person({ interestedIn: 'men' });
    const far = await person({ at: KARACHI });
    const noLocation = await person({ at: null });
    const noPhoto = await person({ photo: false });
    const tooOld = await person({ dateOfBirth: '1960-01-01' });
    const woman = await person({ gender: 'woman', interestedIn: 'men' });
    const paused = await person();
    await h.pool.query('UPDATE profiles SET is_paused = true WHERE user_id = $1', [paused.userId]);
    const suspended = await person();
    await h.pool.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [suspended.userId]);

    const res = await candidates(v, '?limit=20');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const shown = ids(res);
    expect(shown).toContain(fits.userId);
    for (const hidden of [wantsMen, far, noLocation, noPhoto, tooOld, woman, paused, suspended]) {
      expect(shown).not.toContain(hidden.userId);
    }
    const card = res.body.items.find(
      (i: { profile: { userId: string } }) => i.profile.userId === fits.userId,
    );
    expect(card.profile.distance).toEqual({ bucketKm: 4, label: '~4 km' });
    expect(JSON.stringify(card)).not.toMatch(/latitude|longitude|31\.58/);
  });

  it('creates exactly one match from two real likes, even when both like at the same moment', async () => {
    const v = await viewer();
    const m = await person();

    const first = await swipe(v, m, 'like');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.match).toBeNull();
    expect((await swipe(v, m, 'like')).body.error.code).toBe('ALREADY_SWIPED');
    expect(ids(await candidates(v, '?limit=20'))).not.toContain(m.userId);

    const back = await swipe(m, v, 'like');
    expect(back.body.match).toMatchObject({ userId: v.userId, verified: false });
    const list = await h.call('GET', '/v1/match/matches', { token: v.token });
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].userId).toBe(m.userId);

    // Simultaneous mutual likes: the per-pair lock and unique pair key give one match.
    const a = await viewer();
    const b = await person();
    const [ra, rb] = await Promise.all([swipe(a, b, 'like'), swipe(b, a, 'like')]);
    expect([ra.status, rb.status]).toEqual([200, 200]);
    expect([ra.body.match, rb.body.match].filter(Boolean)).toHaveLength(1);
    const { rows } = await h.pool.query(
      'SELECT count(*)::int AS n FROM matches WHERE $1 IN (user_a, user_b)',
      [a.userId],
    );
    expect(rows[0].n).toBe(1);
    const events = await h.pool.query(
      `SELECT count(*)::int AS n FROM outbox_events WHERE event_type = 'match.created'
          AND payload->'userIds' ? $1`,
      [a.userId],
    );
    expect(events.rows[0].n).toBe(1);

    // Unmatch removes it for both people.
    const matchId = list.body.items[0].matchId;
    expect(
      (await h.call('DELETE', `/v1/match/matches/${matchId}`, { token: m.token })).status,
    ).toBe(204);
    expect((await h.call('GET', '/v1/match/matches', { token: v.token })).body.items).toHaveLength(
      0,
    );
    expect(
      (await h.call('DELETE', `/v1/match/matches/${matchId}`, { token: v.token })).status,
    ).toBe(404);
  });

  it('enforces configurable daily limits', async () => {
    await h.pool.query(
      `INSERT INTO app_settings (key, value, description) VALUES ('limits.tiers', $1, 'test')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ free: { dailyLikes: 2 } })],
    );
    h.app.get(MatchSettingsService).invalidate();
    try {
      const v = await viewer();
      const people = await Promise.all([person(), person(), person(), person(), person()]);
      expect((await swipe(v, people[0]!, 'like')).body.quota.likesLeft).toBe(1);
      expect((await swipe(v, people[1]!, 'like')).body.quota.likesLeft).toBe(0);
      const over = await swipe(v, people[2]!, 'like');
      expect(over.status).toBe(429);
      expect(over.body.error.code).toBe('LIKE_LIMIT_REACHED');
      // The refused like was rolled back, so that person is still available.
      expect(ids(await candidates(v, '?limit=20'))).toContain(people[2]!.userId);
      expect((await swipe(v, people[2]!, 'pass')).status).toBe(200);
      expect((await swipe(v, people[3]!, 'super_like')).status).toBe(200);
      expect((await swipe(v, people[4]!, 'super_like')).body.error.code).toBe(
        'SUPER_LIKE_LIMIT_REACHED',
      );
    } finally {
      await h.pool.query(`DELETE FROM app_settings WHERE key = 'limits.tiers'`);
      h.app.get(MatchSettingsService).invalidate();
    }
  });

  it('shows Super Likes on the card and keeps "who liked you" for plans that include it', async () => {
    const v = await viewer();
    const fan = await person();
    const admirer = await person();
    await swipe(fan, v, 'super_like');
    await swipe(admirer, v, 'like');

    const res = await candidates(v, '?limit=20');
    const fanCard = res.body.items.find(
      (i: { profile: { userId: string } }) => i.profile.userId === fan.userId,
    );
    expect(fanCard.superLikedYou).toBe(true);
    // People who liked you rank first.
    expect(ids(res).slice(0, 2).sort()).toEqual([fan.userId, admirer.userId].sort());

    const free = await h.call('GET', '/v1/match/likes', { token: v.token });
    expect(free.body).toEqual({ count: 2, profiles: [] });
    await grant(v, 'gold');
    const gold = await h.call('GET', '/v1/match/likes', { token: v.token });
    expect(gold.body.profiles.map((p: { userId: string }) => p.userId).sort()).toEqual(
      [fan.userId, admirer.userId].sort(),
    );
  });

  it('pages candidates with a stable cursor', async () => {
    const v = await person({
      gender: 'woman',
      interestedIn: 'men',
      at: { latitude: 33.7, longitude: 73.05 },
    });
    const islamabad = { latitude: 33.71, longitude: 73.06 };
    const group = await Promise.all([1, 2, 3].map(() => person({ at: islamabad })));
    const first = await candidates(v, '?limit=2');
    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await candidates(v, `?limit=2&cursor=${first.body.nextCursor}`);
    const all = [...ids(first), ...ids(second)];
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual(group.map((g) => g.userId).sort());
    expect(second.body.nextCursor).toBeNull();
    expect((await candidates(v, '?cursor=not-a-cursor')).status).toBe(400);
  });

  it('applies advanced filters only on plans that include them', async () => {
    const v = await person({
      gender: 'woman',
      interestedIn: 'men',
      at: { latitude: 34.01, longitude: 71.58 },
    });
    const peshawar = { latitude: 34.02, longitude: 71.59 };
    const arabic = await person({ at: peshawar, languages: ['ar'] });
    const urdu = await person({ at: peshawar, languages: ['ur'] });
    const saved = await h.call('PUT', '/v1/match/filters', {
      token: v.token,
      body: { languages: ['ar'] },
    });
    expect(saved.body.languages).toEqual(['ar']);
    expect(ids(await candidates(v, '?limit=20')).sort()).toEqual(
      [arabic.userId, urdu.userId].sort(),
    );
    await grant(v, 'plus');
    expect(ids(await candidates(v, '?limit=20'))).toEqual([arabic.userId]);
    const quota = await h.call('GET', '/v1/match/quota', { token: v.token });
    expect(quota.body).toMatchObject({
      tier: 'plus',
      likesLeft: 'unlimited',
      advancedFilters: true,
    });
  });

  it('rewinds the last swipe on paid plans only, never a match', async () => {
    const v = await viewer();
    const m = await person();
    await swipe(v, m, 'pass');
    const free = await h.call('POST', '/v1/match/rewind', { token: v.token });
    expect(free.status).toBe(403);
    expect(free.body.error.code).toBe('PREMIUM_REQUIRED');

    await grant(v, 'plus');
    const undone = await h.call('POST', '/v1/match/rewind', { token: v.token });
    expect(undone.status, JSON.stringify(undone.body)).toBe(200);
    expect(undone.body.candidate.profile.userId).toBe(m.userId);
    expect(ids(await candidates(v, '?limit=20'))).toContain(m.userId);

    await swipe(m, v, 'like');
    expect((await swipe(v, m, 'like')).body.match).not.toBeNull();
    const again = await h.call('POST', '/v1/match/rewind', { token: v.token });
    expect(again.body.error.code).toBe('REWIND_NOT_POSSIBLE');
  });

  it('boosts once at a time within the monthly allowance', async () => {
    const v = await viewer();
    expect((await h.call('POST', '/v1/match/boost', { token: v.token })).body.error.code).toBe(
      'PREMIUM_REQUIRED',
    );
    await grant(v, 'gold');
    const boosted = await h.call('POST', '/v1/match/boost', { token: v.token });
    expect(boosted.status).toBe(200);
    expect(boosted.body.activeBoostEndsAt).toEqual(expect.any(String));
    expect(boosted.body.boostsLeft).toBe(0);
    expect((await h.call('POST', '/v1/match/boost', { token: v.token })).body.error.code).toBe(
      'BOOST_ACTIVE',
    );
  });

  it('blocks hide both people everywhere and end the match; reports reach the queue', async () => {
    const v = await viewer();
    const m = await person();
    await swipe(v, m, 'like');
    await swipe(m, v, 'like');

    const blocked = await h.call('POST', '/v1/blocks', {
      token: m.token,
      body: { userId: v.userId },
    });
    expect(blocked.status).toBe(204);
    expect((await h.call('GET', '/v1/match/matches', { token: v.token })).body.items).toHaveLength(
      0,
    );
    expect((await h.call('GET', `/v1/profiles/${m.userId}`, { token: v.token })).status).toBe(404);
    expect((await h.call('GET', `/v1/profiles/${v.userId}`, { token: m.token })).status).toBe(404);
    expect((await h.call('GET', '/v1/blocks', { token: m.token })).body[0].userId).toBe(v.userId);

    const other = await person();
    const report = await h.call('POST', '/v1/reports', {
      token: v.token,
      body: {
        userId: other.userId,
        reason: 'fake_profile',
        details: 'Stock photos',
        alsoBlock: true,
      },
    });
    expect(report.status, JSON.stringify(report.body)).toBe(201);
    const { rows } = await h.pool.query(
      `SELECT r.status, r.reason,
              EXISTS (SELECT 1 FROM outbox_events e WHERE e.event_type = 'user.reported'
                        AND e.aggregate_id = r.id::text) AS queued
         FROM user_reports r WHERE r.id = $1`,
      [report.body.reportId],
    );
    expect(rows[0]).toEqual({ status: 'open', reason: 'fake_profile', queued: true });
    expect(ids(await candidates(v, '?limit=20'))).not.toContain(other.userId);
    expect((await swipe(v, other, 'like')).body.error.code).toBe('PROFILE_UNAVAILABLE');
    expect(
      (
        await h.call('POST', '/v1/reports', {
          token: v.token,
          body: { userId: v.userId, reason: 'other' },
        })
      ).status,
    ).toBe(400);

    expect((await h.call('DELETE', `/v1/blocks/${v.userId}`, { token: m.token })).status).toBe(204);
    expect((await h.call('GET', `/v1/profiles/${m.userId}`, { token: v.token })).status).toBe(200);
  });
});
