import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

/**
 * Social networking against real Postgres and Redis: posts, visibility,
 * hybrid home feed (worker fan-out simulated by calling the same SQL),
 * reactions, comments, hashtags, mentions, shares, saves, communities,
 * trending, reports and the optional rewards.
 */
describe('social (integration)', () => {
  let h: Harness;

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
  const post = (p: Person, body: Json) => call(p, 'POST', '/v1/posts', body);
  const ids = (res: { body: Json }) => (res.body.items as { id: string }[]).map((i) => i.id);
  const fanOut = (postId: string) =>
    h.pool.query(
      `INSERT INTO feed_items (user_id, post_id, author_id)
       SELECT f.follower_id, p.id, p.author_id FROM posts p JOIN user_follows f ON f.followee_id = p.author_id
        WHERE p.id = $1 ON CONFLICT DO NOTHING`,
      [postId],
    );
  const follow = (a: Person, b: Person) =>
    h.pool.query('INSERT INTO user_follows (follower_id, followee_id) VALUES ($1, $2)', [
      a.userId,
      b.userId,
    ]);
  const befriend = (a: Person, b: Person) => {
    const [x, y] = [a.userId, b.userId].sort();
    return h.pool.query('INSERT INTO friendships (user_a, user_b) VALUES ($1, $2)', [x, y]);
  };

  beforeAll(async () => {
    h = await createHarness('social');
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it('is off until social.feed is switched on', async () => {
    const a = await person();
    const res = await post(a, { body: 'hello' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('social.feed', true);
    expect((await post(a, { body: 'hello' })).status).toBe(201);
  });

  it('applies visibility: public, followers, friends and only me', async () => {
    const author = await person();
    const follower = await person();
    const friend = await person();
    const stranger = await person();
    await follow(follower, author);
    await befriend(author, friend);
    const made: Record<string, string> = {};
    for (const v of ['public', 'followers', 'friends', 'private']) {
      const res = await post(author, { body: `${v} post`, visibility: v });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      made[v] = res.body.id;
    }
    const seen = async (p: Person) => ids(await call(p, 'GET', `/v1/users/${author.userId}/posts`));
    expect(await seen(author)).toHaveLength(4);
    expect(await seen(follower)).toEqual([made.followers, made.public]);
    expect(await seen(friend)).toEqual([made.friends, made.followers, made.public]);
    expect(await seen(stranger)).toEqual([made.public]);
    expect((await call(stranger, 'GET', `/v1/posts/${made.private}`)).status).toBe(404);

    // Blocks hide everything both ways.
    await call(stranger, 'POST', '/v1/blocks', { userId: author.userId });
    expect(await seen(stranger)).toEqual([]);
  });

  it('builds the home feed from fan-out, popular authors, communities and own posts', async () => {
    const me = await person();
    const normal = await person();
    const famous = await person();
    const other = await person();
    await follow(me, normal);
    await follow(me, famous);
    await h.pool.query('INSERT INTO feed_pull_authors (author_id) VALUES ($1)', [famous.userId]);

    const mine = (await post(me, { body: 'my post' })).body.id as string;
    const pushed = (await post(normal, { body: 'pushed to followers' })).body.id as string;
    await fanOut(pushed);
    const pulled = (await post(famous, { body: 'pulled at read time' })).body.id as string;
    const unrelated = (await post(other, { body: 'not for me' })).body.id as string;
    expect((await call(me, 'PUT', '/v1/communities/hiking/membership')).body).toMatchObject({
      slug: 'hiking',
      joined: true,
    });
    expect((await call(other, 'PUT', '/v1/communities/hiking/membership')).status).toBe(200);
    const inCommunity = (await post(other, { body: 'trail today', community: 'hiking' })).body
      .id as string;
    const outsider = await person();
    expect((await post(outsider, { body: 'x', community: 'hiking' })).body.error.code).toBe(
      'NOT_A_MEMBER',
    );

    const feed = await call(me, 'GET', '/v1/feed?limit=2');
    let all = ids(feed);
    let cursor = feed.body.nextCursor as string | null;
    while (cursor) {
      const next = await call(me, 'GET', `/v1/feed?limit=2&cursor=${cursor}`);
      all = all.concat(ids(next));
      cursor = next.body.nextCursor as string | null;
    }
    expect(all).toEqual([inCommunity, pulled, pushed, mine]);
    expect(all).not.toContain(unrelated);
    expect(ids(await call(me, 'GET', '/v1/communities/hiking/posts'))).toEqual([inCommunity]);
  });

  it('reactions, comments, hashtags, mentions, shares and saves', async () => {
    const a = await person();
    const b = await person();
    const created = await post(a, {
      body: 'Sunset in #Lahore #FoodLover with friends',
      mentions: [b.userId],
    });
    expect(created.body).toMatchObject({
      hashtags: ['foodlover', 'lahore'],
      kind: 'text',
      mine: true,
    });
    expect(created.body.mentions).toEqual([expect.objectContaining({ userId: b.userId })]);
    const id = created.body.id as string;

    const reacted = await call(b, 'PUT', `/v1/posts/${id}/reaction`, { reaction: 'love' });
    expect(reacted.body).toMatchObject({ myReaction: 'love', counts: { reactions: 1 } });
    await call(b, 'PUT', `/v1/posts/${id}/reaction`, { reaction: 'like' });
    expect((await call(a, 'GET', `/v1/posts/${id}`)).body.counts.reactions).toBe(1);

    const c1 = await call(b, 'POST', `/v1/posts/${id}/comments`, { body: 'Beautiful!' });
    expect(c1.status, JSON.stringify(c1.body)).toBe(201);
    const reply = await call(a, 'POST', `/v1/posts/${id}/comments`, {
      body: 'Thanks',
      parentId: c1.body.id,
    });
    expect(reply.body.parentId).toBe(c1.body.id);
    expect(
      (await call(a, 'POST', `/v1/posts/${id}/comments`, { body: 'x', parentId: reply.body.id }))
        .status,
    ).toBe(400);
    expect((await call(a, 'GET', `/v1/posts/${id}/comments`)).body.items).toHaveLength(2);
    // The post author may remove comments on their post.
    expect((await call(a, 'DELETE', `/v1/comments/${c1.body.id}`)).status).toBe(204);
    expect((await call(a, 'GET', `/v1/posts/${id}`)).body.counts.comments).toBe(1);

    expect(ids(await call(b, 'GET', '/v1/hashtags/LAHORE/posts'))).toEqual([id]);
    const tags = await call(b, 'GET', '/v1/hashtags/trending');
    expect(tags.body).toEqual(expect.arrayContaining([{ tag: 'lahore', posts: 1 }]));

    const shared = await call(b, 'POST', `/v1/posts/${id}/share`, { body: 'Look at this' });
    expect(shared.body).toMatchObject({ kind: 'share', shared: { id } });
    expect((await call(a, 'POST', `/v1/posts/${id}/share`, {})).body.error.code).toBe(
      'NOT_SHAREABLE',
    );
    expect((await call(a, 'GET', `/v1/posts/${id}`)).body.counts.shares).toBe(1);

    expect((await call(b, 'PUT', `/v1/posts/${id}/saved`)).status).toBe(204);
    expect(ids(await call(b, 'GET', '/v1/saved-posts'))).toEqual([id]);

    // Editing updates hashtags; deleting removes it everywhere.
    const edited = await call(a, 'PATCH', `/v1/posts/${id}`, { body: 'Now just #karachi' });
    expect(edited.body).toMatchObject({ hashtags: ['karachi'] });
    expect(edited.body.editedAt).not.toBeNull();
    expect(ids(await call(b, 'GET', '/v1/hashtags/lahore/posts'))).toEqual([]);
    expect((await call(a, 'DELETE', `/v1/posts/${id}`)).status).toBe(204);
    expect(ids(await call(b, 'GET', '/v1/saved-posts'))).toEqual([]);
    expect((await call(b, 'GET', `/v1/posts/${shared.body.id}`)).body.shared).toBeNull();

    expect((await post(a, { body: 'call me on 0300 1234567' })).body.error.code).toBe(
      'CONTACT_INFO_NOT_ALLOWED',
    );
  });

  it('photo posts stay hidden from others until the media is approved', async () => {
    const a = await person();
    const b = await person();
    const file = await sharp({
      create: { width: 800, height: 600, channels: 3, background: '#3366ff' },
    })
      .jpeg()
      .toBuffer();
    const ticket = await call(a, 'POST', '/v1/media/uploads', {
      kind: 'photo',
      contentType: 'image/jpeg',
      byteSize: file.length,
    });
    expect(
      (await h.call('PUT', ticket.body.uploadUrl, { raw: file, contentType: 'image/jpeg' })).status,
    ).toBe(204);
    const res = await post(a, { body: 'New photo', mediaUploadIds: [ticket.body.uploadId] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ kind: 'photo', moderationStatus: 'pending' });
    expect(res.body.media[0]).toMatchObject({ kind: 'photo', moderationStatus: 'pending' });
    expect((await call(b, 'GET', `/v1/posts/${res.body.id}`)).status).toBe(404);
    await h.pool.query(`UPDATE post_media SET moderation_status = 'approved' WHERE post_id = $1`, [
      res.body.id,
    ]);
    await h.pool.query(`UPDATE posts SET moderation_status = 'approved' WHERE id = $1`, [
      res.body.id,
    ]);
    const seen = await call(b, 'GET', `/v1/posts/${res.body.id}`);
    expect(seen.body.media[0].moderationStatus).toBeUndefined();
    expect(seen.body.media[0].url).toContain('/v1/media/files/');
  });

  it('trending ranks engagement, and reports send a post back to review', async () => {
    const a = await person();
    const quiet = (await post(a, { body: 'quiet' })).body.id as string;
    const busy = (await post(a, { body: 'busy' })).body.id as string;
    const reporters: Person[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await person();
      reporters.push(p);
      await call(p, 'PUT', `/v1/posts/${busy}/reaction`, {});
    }
    await h.redis.del('social:trending:v1');
    const trending = ids(await call(a, 'GET', '/v1/feed/trending?limit=30'));
    expect(trending.indexOf(busy)).toBeLessThan(trending.indexOf(quiet));

    for (const p of reporters) {
      const r = await call(p, 'POST', `/v1/posts/${busy}/report`, { reason: 'spam_scam' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    expect(
      (await call(reporters[0]!, 'POST', `/v1/posts/${busy}/report`, { reason: 'spam_scam' }))
        .status,
    ).toBe(404);
    const report = await h.pool.query(
      `SELECT context, post_id FROM user_reports WHERE post_id = $1 LIMIT 1`,
      [busy],
    );
    expect(report.rows[0]).toMatchObject({ context: 'post', post_id: busy });
    expect((await call(reporters[0]!, 'GET', `/v1/posts/${busy}`)).status).toBe(404);
    expect((await call(a, 'GET', `/v1/posts/${busy}`)).body.moderationStatus).toBe('pending');
  });

  it('optional rewards stay off until their flags are on', async () => {
    const a = await person();
    expect((await call(a, 'POST', '/v1/rewards/check-in')).body.error.code).toBe(
      'FEATURE_DISABLED',
    );
    expect((await call(a, 'GET', '/v1/rankings')).body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('rewards.dailyCheckIn', true);
    await h.setFlag('social.achievements', true);
    await h.setFlag('social.rankings', true);

    const first = await call(a, 'POST', '/v1/rewards/check-in');
    expect(first.body).toMatchObject({ streak: 1, pointsAwarded: 5, points: 5 });
    expect((await call(a, 'POST', '/v1/rewards/check-in')).body.error.code).toBe(
      'ALREADY_CHECKED_IN',
    );
    await post(a, { body: 'my first post' });
    const summary = await call(a, 'GET', '/v1/rewards');
    expect(summary.body).toMatchObject({
      points: 15,
      streak: 1,
      checkedInToday: true,
      showInRankings: false,
    });
    expect(
      summary.body.achievements.find((x: Json) => x.slug === 'first_post').awardedAt,
    ).not.toBeNull();

    // Rankings are opt-in.
    const fan = await person();
    const p = (await post(a, { body: 'rank me' })).body.id as string;
    await call(fan, 'PUT', `/v1/posts/${p}/reaction`, {});
    expect((await call(fan, 'GET', '/v1/rankings')).body).toEqual([]);
    await call(a, 'PUT', '/v1/rewards/settings', { showInRankings: true });
    const ranks = await call(fan, 'GET', '/v1/rankings');
    expect(ranks.body[0]).toMatchObject({ rank: 1, author: { userId: a.userId } });
  });
});
