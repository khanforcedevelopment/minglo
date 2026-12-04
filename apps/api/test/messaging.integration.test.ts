import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

/**
 * Private messaging against real Postgres and Redis: permissions, idempotent
 * sends, sequence sync, receipts, unread counters, realtime publishing,
 * blocks, media moderation, reactions, unsend, search, archive/mute/delete,
 * anti-spam and reporting.
 */
describe('messaging (integration)', () => {
  let h: Harness;
  let sub: Redis;
  const events: { channel: string; event: Json }[] = [];

  interface Person {
    userId: string;
    token: string;
  }

  const person = async (displayName?: string): Promise<Person> =>
    h.register((displayName ? { displayName } : {}) as never);
  const call = (
    p: Person,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
  ) => h.call(method, url, { token: p.token, ...(body === undefined ? {} : { body }) });
  const match = (a: Person, b: Person) => {
    const [x, y] = [a.userId, b.userId].sort();
    return h.pool.query('INSERT INTO matches (user_a, user_b) VALUES ($1, $2)', [x, y]);
  };
  const open = async (a: Person, b: Person) => {
    const res = await call(a, 'POST', '/v1/conversations', { userId: b.userId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  };
  const text = (p: Person, conv: string, body: string, extra: Json = {}) =>
    call(p, 'POST', `/v1/conversations/${conv}/messages`, {
      clientId: randomUUID(),
      kind: 'text',
      body,
      ...extra,
    });
  const listen = async (p: Person) => {
    await sub.subscribe(`rt:u:${p.userId}`);
  };
  const eventsFor = (p: Person) =>
    events.filter((e) => e.channel === `rt:u:${p.userId}`).map((e) => e.event);

  beforeAll(async () => {
    h = await createHarness('messaging');
    sub = h.redis.duplicate();
    sub.on('message', (channel, message) =>
      events.push({ channel, event: JSON.parse(message) as Json }),
    );
  }, 60_000);

  afterAll(async () => {
    await sub?.quit();
    await h?.close();
  });

  it('is off until messaging.enabled is switched on, and needs a reason to talk', async () => {
    const a = await person();
    const b = await person();
    const res = await call(a, 'POST', '/v1/conversations', { userId: b.userId });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FEATURE_DISABLED');
    await h.setFlag('messaging.enabled', true);
    const stranger = await call(a, 'POST', '/v1/conversations', { userId: b.userId });
    expect(stranger.status).toBe(403);
    expect(stranger.body.error.code).toBe('CANNOT_MESSAGE');
    await match(a, b);
    const first = await open(a, b);
    expect(await open(b, a)).toBe(first); // one conversation per pair
    const outsider = await person();
    expect((await call(outsider, 'GET', `/v1/conversations/${first}`)).status).toBe(404);
    expect((await text(outsider, first, 'hi')).status).toBe(404);
    expect((await call(outsider, 'GET', `/v1/conversations/${first}/messages`)).status).toBe(404);
  });

  it('sends idempotently, numbers messages and syncs after a reconnect', async () => {
    const a = await person();
    const b = await person();
    await match(a, b);
    const conv = await open(a, b);
    await listen(b);
    const clientId = randomUUID();
    const send = () =>
      call(a, 'POST', `/v1/conversations/${conv}/messages`, {
        clientId,
        kind: 'text',
        body: 'Hi!',
      });
    const [r1, r2] = await Promise.all([send(), send()]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.id).toBe(r2.body.id); // retry returns the same message
    expect(r1.body).toMatchObject({ seq: 1, mine: true, kind: 'text', body: 'Hi!' });
    for (const body of ['two', 'three', 'four'])
      expect((await text(a, conv, body)).status).toBe(201);
    const history = await call(b, 'GET', `/v1/conversations/${conv}/messages?limit=2`);
    expect(history.body.items.map((m: Json) => m.seq)).toEqual([3, 4]);
    expect(history.body.nextBefore).toBe(3);
    const older = await call(b, 'GET', `/v1/conversations/${conv}/messages?before=3`);
    expect(older.body.items.map((m: Json) => m.body)).toEqual(['Hi!', 'two']);
    const sync = await call(b, 'GET', `/v1/conversations/${conv}/messages?after=2&limit=1`);
    expect(sync.body).toMatchObject({ hasMore: true });
    expect(sync.body.items[0].seq).toBe(3);
    const both = await call(b, 'GET', `/v1/conversations/${conv}/messages?after=1&before=3`);
    expect(both.status).toBe(400);
    // Realtime: the recipient's channel got the new messages, shaped for them.
    await expect.poll(() => eventsFor(b).filter((e) => e.type === 'message.new').length).toBe(4);
    expect(eventsFor(b)[0]).toMatchObject({ type: 'message.new', data: { mine: false, seq: 1 } });
  });

  it('tracks unread counts, delivery and read receipts (reciprocal setting)', async () => {
    const a = await person();
    const b = await person();
    await match(a, b);
    const conv = await open(a, b);
    for (const body of ['one', 'two', 'three']) await text(a, conv, body);
    expect((await call(b, 'GET', '/v1/conversations/unread')).body).toEqual({
      conversations: 1,
      messages: 3,
    });
    await listen(a);
    const r = await call(b, 'PUT', `/v1/conversations/${conv}/receipts`, {
      deliveredSeq: 3,
      readSeq: 2,
    });
    expect(r.body).toEqual({ deliveredSeq: 3, readSeq: 2 });
    const inbox = await call(b, 'GET', '/v1/conversations');
    expect(inbox.body.items[0]).toMatchObject({ id: conv, unreadCount: 1 });
    const mine = await call(a, 'GET', `/v1/conversations/${conv}`);
    expect(mine.body).toMatchObject({ peerReadSeq: 2, peerDeliveredSeq: 3, unreadCount: 0 });
    await expect
      .poll(() => eventsFor(a).some((e) => e.type === 'receipt' && e.data.readSeq === 2))
      .toBe(true);
    // Read receipts off: neither side sees the other's.
    await call(b, 'PUT', '/v1/messaging/settings', { readReceipts: false });
    expect((await call(a, 'GET', `/v1/conversations/${conv}`)).body.peerReadSeq).toBeNull();
    expect((await call(b, 'GET', `/v1/conversations/${conv}`)).body.peerReadSeq).toBeNull();
    // A read cursor past the end is clamped.
    await call(b, 'PUT', `/v1/conversations/${conv}/receipts`, { readSeq: 99 });
    expect((await call(b, 'GET', '/v1/conversations/unread')).body.messages).toBe(0);
  });

  it('a block stops messages immediately and hides the conversation', async () => {
    const a = await person();
    const b = await person();
    await match(a, b);
    const conv = await open(a, b);
    await h.redis.sadd(`rt:conv:${conv}`, a.userId, b.userId);
    expect((await text(b, conv, 'hello')).status).toBe(201);
    expect((await call(a, 'POST', '/v1/blocks', { userId: b.userId })).status).toBe(204);
    const after = await text(b, conv, 'are you there?');
    expect(after.status).toBe(404);
    expect((await call(a, 'GET', '/v1/conversations')).body.items).toEqual([]);
    expect(await h.redis.exists(`rt:conv:${conv}`)).toBe(0); // typing stops too
    await call(a, 'DELETE', `/v1/blocks/${b.userId}`);
    // Unblocking does not restore the match, so they still cannot write.
    const reopened = await text(a, conv, 'sorry');
    expect(reopened.status).toBe(403);
    expect(reopened.body.error.code).toBe('CANNOT_MESSAGE');
    expect((await call(a, 'GET', `/v1/conversations/${conv}`)).body.canMessage).toBe(false);
  });

  it('accepting a message request opens a conversation with that first message', async () => {
    const a = await person();
    const b = await person();
    await h.setFlag('discover.enabled', true);
    await h.pool.query(
      `INSERT INTO message_requests (sender_id, recipient_id, body) VALUES ($1, $2, 'Hi, love your photos of Hunza!')`,
      [a.userId, b.userId],
    );
    const req = (await call(b, 'GET', '/v1/message-requests?box=incoming')).body[0];
    expect((await call(b, 'POST', `/v1/message-requests/${req.id}/accept`)).status).toBe(204);
    const inbox = await call(b, 'GET', '/v1/conversations');
    expect(inbox.body.items[0]).toMatchObject({
      origin: 'request',
      unreadCount: 1,
      lastMessage: { seq: 1, preview: 'Hi, love your photos of Hunza!', senderId: a.userId },
      canMessage: true,
    });
    expect((await text(b, inbox.body.items[0].id, 'Thanks!')).status).toBe(201);
  });

  it('holds photos back from the recipient until approved; reacts, replies and unsends', async () => {
    const a = await person();
    const b = await person();
    await match(a, b);
    const conv = await open(a, b);
    const file = await sharp({
      create: { width: 640, height: 480, channels: 3, background: '#f80' },
    })
      .jpeg()
      .toBuffer();
    const ticket = await call(a, 'POST', '/v1/media/uploads', {
      kind: 'photo',
      contentType: 'image/jpeg',
      byteSize: file.length,
    });
    await h.call('PUT', ticket.body.uploadUrl, { raw: file, contentType: 'image/jpeg' });
    const sent = await call(a, 'POST', `/v1/conversations/${conv}/messages`, {
      clientId: randomUUID(),
      kind: 'photo',
      mediaUploadId: ticket.body.uploadId,
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.media).toMatchObject({ status: 'pending', width: 640 });
    expect(sent.body.media.url).toContain('/v1/media/files/'); // the sender sees their own photo
    const seen = async () =>
      (await call(b, 'GET', `/v1/conversations/${conv}/messages`)).body.items[0].media;
    expect(await seen()).toMatchObject({ status: 'pending', url: null });
    const outbox = await h.pool.query(
      `SELECT 1 FROM outbox_events WHERE event_type = 'media.moderation.requested' AND aggregate_id = $1`,
      [sent.body.id],
    );
    expect(outbox.rowCount).toBe(1);
    await h.pool.query(`UPDATE messages SET moderation_status = 'approved' WHERE id = $1`, [
      sent.body.id,
    ]);
    expect((await seen()).url).toContain('/v1/media/files/');

    const reply = await text(b, conv, 'Beautiful!', { replyToId: sent.body.id });
    expect(reply.body.replyTo).toMatchObject({ id: sent.body.id, kind: 'photo' });
    const reacted = await call(a, 'PUT', `/v1/messages/${reply.body.id}/reaction`, { emoji: '❤️' });
    expect(reacted.body.reactions).toEqual([{ emoji: '❤️', userId: a.userId }]);
    expect(
      (await call(a, 'PUT', `/v1/messages/${reply.body.id}/reaction`, { emoji: '💩' })).status,
    ).toBe(400);
    expect((await call(a, 'DELETE', `/v1/messages/${reply.body.id}`)).status).toBe(403);
    expect((await call(a, 'DELETE', `/v1/messages/${sent.body.id}`)).status).toBe(204);
    const gone = (await call(b, 'GET', `/v1/conversations/${conv}/messages`)).body.items[0];
    expect(gone).toMatchObject({ deleted: true, media: null, body: null });
    const queued = await h.pool.query('SELECT 1 FROM storage_deletions WHERE object_key LIKE $1', [
      `chat/${conv}/%`,
    ]);
    expect(queued.rowCount).toBe(1);
  });

  it('archives, mutes, deletes for me, and searches by name and text', async () => {
    const a = await person('Zarmeen');
    const b = await person('Bilal');
    const c = await person('Hamza');
    await match(a, b);
    await match(a, c);
    const ab = await open(a, b);
    const ac = await open(a, c);
    await text(b, ab, 'Shall we get karak chai tomorrow?');
    await text(c, ac, 'Good morning');
    const search = async (q: string) =>
      (await call(a, 'GET', `/v1/conversations?q=${encodeURIComponent(q)}`)).body.items.map(
        (i: Json) => i.id,
      );
    expect(await search('karak')).toEqual([ab]);
    expect(await search('Hamz')).toEqual([ac]);
    expect(await search('100%_')).toEqual([]);

    const muted = await call(a, 'PATCH', `/v1/conversations/${ab}`, {
      archived: true,
      muteMinutes: 60,
    });
    expect(muted.body.archived).toBe(true);
    expect(muted.body.mutedUntil).not.toBeNull();
    const ids = async (archived: boolean) =>
      (await call(a, 'GET', `/v1/conversations?archived=${archived}`)).body.items.map(
        (i: Json) => i.id,
      );
    expect(await ids(false)).toEqual([ac]);
    expect(await ids(true)).toEqual([ab]);
    expect(
      (await call(a, 'PATCH', `/v1/conversations/${ab}`, { muteMinutes: 0 })).body.mutedUntil,
    ).toBeNull();

    expect((await call(a, 'DELETE', `/v1/conversations/${ac}`)).status).toBe(204);
    expect(await ids(false)).toEqual([]);
    await text(c, ac, 'Hello again');
    expect(await ids(false)).toEqual([ac]);
    const history = (await call(a, 'GET', `/v1/conversations/${ac}/messages`)).body.items;
    expect(history.map((m: Json) => m.body)).toEqual(['Hello again']); // old messages stay hidden
  });

  it('refuses copy-paste spam to many people and invalid messages', async () => {
    const spammer = await person();
    // Default duplicateLimit: the same text to 5 different people per hour.
    const pitch = 'Earn money fast, message me on the other app';
    const results: number[] = [];
    for (let i = 0; i < 6; i++) {
      const target = await person();
      await match(spammer, target);
      const conv = await open(spammer, target);
      results.push((await text(spammer, conv, pitch)).status);
    }
    expect(results).toEqual([201, 201, 201, 201, 201, 429]);
    const fresh = await person();
    const friend = await person();
    await match(fresh, friend);
    const conv = await open(fresh, friend);
    expect((await text(fresh, conv, '')).status).toBe(400);
    expect((await text(fresh, conv, 'x'.repeat(4001))).status).toBe(400);
    expect(
      (
        await call(fresh, 'POST', `/v1/conversations/${conv}/messages`, {
          clientId: randomUUID(),
          kind: 'sticker',
          sticker: 'not_a_sticker',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(fresh, 'POST', `/v1/conversations/${conv}/messages`, {
          clientId: randomUUID(),
          kind: 'sticker',
          sticker: 'coffee_date',
        })
      ).body,
    ).toMatchObject({ kind: 'sticker', sticker: 'coffee_date' });
  });

  it('reports a message with evidence and can block at the same time', async () => {
    const a = await person();
    const b = await person();
    await match(a, b);
    const conv = await open(a, b);
    const bad = await text(b, conv, 'something abusive');
    expect(
      (await call(a, 'POST', `/v1/messages/${bad.body.id}/report`, { reason: 'harassment' }))
        .status,
    ).toBe(201);
    expect(
      (await call(a, 'POST', `/v1/messages/${bad.body.id}/report`, { reason: 'harassment' }))
        .status,
    ).toBe(409);
    const own = await text(a, conv, 'mine');
    expect(
      (await call(a, 'POST', `/v1/messages/${own.body.id}/report`, { reason: 'other' })).status,
    ).toBe(400);
    const row = await h.pool.query(
      `SELECT context, evidence, reported_id FROM user_reports WHERE message_id = $1`,
      [bad.body.id],
    );
    expect(row.rows[0]).toEqual({
      context: 'message',
      evidence: 'something abusive',
      reported_id: b.userId,
    });
    const another = await text(b, conv, 'more');
    await call(a, 'POST', `/v1/messages/${another.body.id}/report`, {
      reason: 'spam_scam',
      alsoBlock: true,
    });
    expect((await text(b, conv, 'still here?')).status).toBe(404);
  });

  it('registers push tokens per device', async () => {
    const a = await person();
    const b = await person();
    const token = 'ExponentPushToken[abc123def456]';
    expect((await call(a, 'PUT', '/v1/push-tokens', { token, platform: 'android' })).status).toBe(
      204,
    );
    expect((await call(b, 'PUT', '/v1/push-tokens', { token, platform: 'android' })).status).toBe(
      204,
    );
    const owner = await h.pool.query('SELECT user_id FROM push_tokens WHERE token = $1', [token]);
    expect(owner.rows[0].user_id).toBe(b.userId); // the device now belongs to b
    expect((await call(b, 'DELETE', '/v1/push-tokens', { token })).status).toBe(204);
    expect((await h.pool.query('SELECT 1 FROM push_tokens')).rowCount).toBe(0);
  });
});
