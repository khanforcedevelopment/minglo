import { generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SignJWT, importPKCS8 } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createAuthenticator } from '../src/auth';
import { type EventBus, type Gateway, createGateway } from '../src/server';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const presence = {
  ping: vi.fn(async () => 'PONG'),
  hset: vi.fn(async () => 1),
  hdel: vi.fn(async () => 1),
  set: vi.fn(async (_key: string, _value: string, _mode: 'EX', _seconds: number) => 'OK'),
  del: vi.fn(async (..._keys: string[]) => 1),
};

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const AUTH_ENV = {
  AUTH_JWT_PUBLIC_KEY: PUBLIC_PEM,
  AUTH_ISSUER: 'minglo-api',
  AUTH_AUDIENCE: 'minglo-app',
};

/** In-memory stand-in for the Redis revocation keys written by the API. */
const revokedKeys = new Set<string>();
const store = {
  mget: vi.fn(async (...keys: string[]) => keys.map((k) => (revokedKeys.has(k) ? '1' : null))),
};

async function token(
  opts: { sub?: string; sid?: string; ttl?: number; typ?: string; aud?: string } = {},
) {
  const key = await importPKCS8(PRIVATE_PEM, 'EdDSA');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sid: opts.sid ?? 'sess-1', typ: opts.typ ?? 'access', amr: ['pwd'] })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(opts.sub ?? 'user-1')
    .setIssuer('minglo-api')
    .setAudience(opts.aud ?? 'minglo-app')
    .setIssuedAt(now)
    .setExpirationTime(now + (opts.ttl ?? 900))
    .sign(key);
}

let gateway: Gateway | undefined;

/** In-memory Redis pub/sub + sets, shared by every gateway in a test (like one Redis). */
function memoryBus() {
  const handlers: Array<(channel: string, message: string) => void> = [];
  const sets = new Map<string, string[]>();
  const subscribed = new Set<string>();
  const bus: EventBus = {
    subscribe: async (ch) => subscribed.add(ch),
    unsubscribe: async (ch) => subscribed.delete(ch),
    onMessage: (h) => handlers.push(h),
    publish: async (ch, msg) => {
      for (const h of handlers) h(ch, msg);
      return handlers.length;
    },
    members: async (key) => sets.get(key) ?? [],
    isMember: async (key, member) => (sets.get(key) ?? []).includes(member),
  };
  return { bus, sets, subscribed };
}

async function start(
  overrides: {
    maxConnections?: number;
    heartbeatMs?: number;
    authTimeoutMs?: number;
    bus?: EventBus;
  } = {},
) {
  gateway = await createGateway({
    env: {
      APP_ENV: 'test',
      APP_VERSION: 't',
      REALTIME_MAX_CONNECTIONS: overrides.maxConnections ?? 3,
      REALTIME_HEARTBEAT_MS: overrides.heartbeatMs ?? 60_000,
    },
    logger,
    presence,
    auth: createAuthenticator(AUTH_ENV, store),
    instanceId: 'test-instance',
    authTimeoutMs: overrides.authTimeoutMs ?? 2_000,
    bus: overrides.bus,
  });
  await gateway.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = gateway.app.server.address() as AddressInfo;
  return `ws://127.0.0.1:${port}/ws`;
}

/** Collects frames so tests never miss one that arrives before they await it. */
function connect(url: string) {
  const ws = new WebSocket(url);
  const queue: Array<Record<string, unknown>> = [];
  const waiters: Array<(m: Record<string, unknown>) => void> = [];
  ws.on('message', (d) => {
    const msg = JSON.parse(d.toString()) as Record<string, unknown>;
    const w = waiters.shift();
    if (w) w(msg);
    else queue.push(msg);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  return {
    ws,
    closed,
    next: () =>
      new Promise<Record<string, unknown>>((resolve) => {
        const m = queue.shift();
        if (m) resolve(m);
        else waiters.push(resolve);
      }),
    send: (frame: unknown) => ws.send(JSON.stringify(frame)),
  };
}

afterEach(async () => {
  revokedKeys.clear();
  await gateway?.app.close();
  gateway = undefined;
});

describe('realtime gateway', () => {
  it('serves health and readiness', async () => {
    await start();
    const health = await gateway!.app.inject({ method: 'GET', url: '/health' });
    expect(health.json()).toMatchObject({ status: 'ok', service: 'realtime' });
    const ready = await gateway!.app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
  });

  it('requires an auth frame before anything else, then answers ping', async () => {
    const c = connect(await start());
    expect(await c.next()).toMatchObject({ type: 'hello' });
    c.send({ type: 'ping', id: 'early' });
    expect(await c.next()).toMatchObject({ type: 'error', data: { code: 'AUTH_REQUIRED' } });
    c.send({ type: 'auth', id: 'a1', data: { accessToken: await token() } });
    expect(await c.next()).toMatchObject({ type: 'welcome', id: 'a1', data: { userId: 'user-1' } });
    expect(presence.set).toHaveBeenCalledWith(
      'presence:user:user-1',
      '1',
      'EX',
      expect.any(Number),
    );
    c.send({ type: 'ping', id: 'p1' });
    expect(await c.next()).toMatchObject({ type: 'pong', id: 'p1' });
    c.ws.close();
    await vi.waitFor(() => expect(presence.del).toHaveBeenCalledWith('presence:user:user-1'));
  });

  it('rejects invalid, wrong-audience and non-access tokens with 4401', async () => {
    const url = await start();
    for (const bad of ['not-a-jwt', await token({ aud: 'other' }), await token({ typ: 'mfa' })]) {
      const c = connect(url);
      await c.next();
      c.send({ type: 'auth', data: { accessToken: bad } });
      expect((await c.closed).code).toBe(4401);
    }
  });

  it('closes sockets that never authenticate', async () => {
    const c = connect(await start({ authTimeoutMs: 100 }));
    await c.next();
    expect(await c.closed).toMatchObject({ code: 4401, reason: 'authentication required' });
  });

  it('refuses revoked sessions and disconnects on later revocation', async () => {
    revokedKeys.add('auth:revoked:sid:sess-dead');
    const url = await start({ heartbeatMs: 150 });
    const dead = connect(url);
    await dead.next();
    dead.send({ type: 'auth', data: { accessToken: await token({ sid: 'sess-dead' }) } });
    expect((await dead.closed).code).toBe(4401);

    const live = connect(url);
    await live.next();
    live.send({
      type: 'auth',
      data: { accessToken: await token({ sub: 'user-2', sid: 'sess-2' }) },
    });
    expect(await live.next()).toMatchObject({ type: 'welcome' });
    revokedKeys.add('auth:blocked:user:user-2'); // e.g. account suspended
    expect(await live.closed).toMatchObject({ code: 4401, reason: 'session revoked' });
  });

  it('rejects unknown events explicitly and invalid frames', async () => {
    const c = connect(await start());
    await c.next();
    c.send({ type: 'auth', data: { accessToken: await token() } });
    await c.next();
    c.send({ type: 'message.send', id: 'm1', data: { text: 'hi' } });
    expect(await c.next()).toMatchObject({ type: 'error', data: { code: 'NOT_IMPLEMENTED' } });
    c.ws.send('not json');
    expect(await c.next()).toMatchObject({ type: 'error', data: { code: 'INVALID_FRAME' } });
    c.ws.close();
  });

  it('enforces the per-instance connection limit', async () => {
    const url = await start({ maxConnections: 2 });
    const a = connect(url);
    const b = connect(url);
    await Promise.all([a.next(), b.next()]);
    const c = connect(url);
    expect((await c.closed).code).toBe(1013);
    a.ws.close();
    b.ws.close();
  });

  it('drains connections with a reconnect hint', async () => {
    const c = connect(await start());
    await c.next();
    await gateway!.drain();
    expect((await c.closed).code).toBe(1012);
    const ready = await gateway!.app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(503);
  });

  it('delivers published events to every device of that member only', async () => {
    const { bus, subscribed } = memoryBus();
    const url = await start({ bus });
    const phone = connect(url);
    const tablet = connect(url);
    const other = connect(url);
    await Promise.all([phone.next(), tablet.next(), other.next()]);
    phone.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-1' }) } });
    tablet.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-1', sid: 's2' }) } });
    other.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-2', sid: 's3' }) } });
    await Promise.all([phone.next(), tablet.next(), other.next()]);
    expect(subscribed).toEqual(new Set(['rt:u:user-1', 'rt:u:user-2']));
    const frame = { type: 'message.new', data: { id: 'm1', seq: 1 } };
    await bus.publish('rt:u:user-1', JSON.stringify(frame));
    expect(await phone.next()).toEqual(frame);
    expect(await tablet.next()).toEqual(frame);
    other.send({ type: 'ping', id: 'p' });
    expect(await other.next()).toMatchObject({ type: 'pong' }); // nothing else was queued
    phone.ws.close();
    tablet.ws.close();
    await vi.waitFor(() => expect(subscribed.has('rt:u:user-1')).toBe(false));
    other.ws.close();
  });

  it('relays typing only between members of the conversation', async () => {
    const { bus, sets } = memoryBus();
    const conv = '0190a1b2-0000-7000-8000-000000000001';
    sets.set(`rt:conv:${conv}`, ['user-1', 'user-2']);
    const url = await start({ bus });
    const a = connect(url);
    const b = connect(url);
    const outsider = connect(url);
    await Promise.all([a.next(), b.next(), outsider.next()]);
    a.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-1' }) } });
    b.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-2', sid: 's2' }) } });
    outsider.send({
      type: 'auth',
      data: { accessToken: await token({ sub: 'user-3', sid: 's3' }) },
    });
    await Promise.all([a.next(), b.next(), outsider.next()]);
    a.send({ type: 'typing', data: { conversationId: conv, typing: true } });
    expect(await b.next()).toEqual({
      type: 'typing',
      data: { conversationId: conv, userId: 'user-1', typing: true },
    });
    outsider.send({ type: 'typing', id: 't', data: { conversationId: conv, typing: true } });
    expect(await outsider.next()).toMatchObject({ type: 'error', data: { code: 'FORBIDDEN' } });
    outsider.send({ type: 'typing', id: 'bad', data: { conversationId: 'x', typing: true } });
    expect(await outsider.next()).toMatchObject({ type: 'error', data: { code: 'INVALID_FRAME' } });
    // After a block the API removes the member set: typing stops immediately.
    sets.delete(`rt:conv:${conv}`);
    a.send({ type: 'typing', id: 't2', data: { conversationId: conv, typing: false } });
    expect(await a.next()).toMatchObject({ type: 'error', data: { code: 'FORBIDDEN' } });
    for (const c of [a, b, outsider]) c.ws.close();
  });

  it('delivers live room events only to members the API let in, and drops removed people', async () => {
    const { bus, sets, subscribed } = memoryBus();
    const stream = '0190a1b2-0000-7000-8000-000000000009';
    sets.set(`rt:live:members:${stream}`, ['user-1', 'user-2']);
    const url = await start({ bus });
    const a = connect(url);
    const b = connect(url);
    const outsider = connect(url);
    await Promise.all([a.next(), b.next(), outsider.next()]);
    a.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-1' }) } });
    b.send({ type: 'auth', data: { accessToken: await token({ sub: 'user-2', sid: 's2' }) } });
    outsider.send({
      type: 'auth',
      data: { accessToken: await token({ sub: 'user-3', sid: 's3' }) },
    });
    await Promise.all([a.next(), b.next(), outsider.next()]);

    a.send({ type: 'live.join', id: 'j1', data: { streamId: stream } });
    b.send({ type: 'live.join', id: 'j2', data: { streamId: stream } });
    outsider.send({ type: 'live.join', id: 'j3', data: { streamId: stream } });
    expect(await a.next()).toEqual({ type: 'live.joined', id: 'j1', data: { streamId: stream } });
    expect(await b.next()).toMatchObject({ type: 'live.joined' });
    expect(await outsider.next()).toMatchObject({ type: 'error', data: { code: 'FORBIDDEN' } });
    expect(subscribed.has(`rt:live:${stream}`)).toBe(true);

    const comment = JSON.stringify({
      type: 'live.comment',
      data: { streamId: stream, body: 'hi' },
    });
    await bus.publish(`rt:live:${stream}`, comment);
    expect(await a.next()).toMatchObject({ type: 'live.comment' });
    expect(await b.next()).toMatchObject({ type: 'live.comment' });

    // The host removed user-2: their socket leaves the room.
    await bus.publish(
      `rt:live:${stream}`,
      JSON.stringify({ type: 'live.kick', data: { streamId: stream, userId: 'user-2' } }),
    );
    expect(await a.next()).toMatchObject({ type: 'live.kick' });
    await bus.publish(`rt:live:${stream}`, comment);
    expect(await a.next()).toMatchObject({ type: 'live.comment' });
    b.send({ type: 'ping', id: 'p' });
    expect(await b.next()).toMatchObject({ type: 'pong' }); // no room frames reached b

    // The stream ends: everyone gets it once and the gateway unsubscribes.
    await bus.publish(
      `rt:live:${stream}`,
      JSON.stringify({ type: 'live.ended', data: { streamId: stream, status: 'ended' } }),
    );
    expect(await a.next()).toMatchObject({ type: 'live.ended' });
    await vi.waitFor(() => expect(subscribed.has(`rt:live:${stream}`)).toBe(false));
    for (const c of [a, b, outsider]) c.ws.close();
  });
});
