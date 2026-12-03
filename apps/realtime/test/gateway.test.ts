import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { type Gateway, createGateway } from '../src/server';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const presence = {
  ping: vi.fn(async () => 'PONG'),
  hset: vi.fn(async () => 1),
  hdel: vi.fn(async () => 1),
};

let gateway: Gateway | undefined;

async function start(overrides: Partial<Parameters<typeof createGateway>[0]['env']> = {}) {
  gateway = await createGateway({
    env: {
      APP_ENV: 'test',
      APP_VERSION: 't',
      REALTIME_MAX_CONNECTIONS: 2,
      REALTIME_HEARTBEAT_MS: 60_000,
      ...overrides,
    },
    logger,
    presence,
    instanceId: 'test-instance',
  });
  await gateway.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = gateway.app.server.address() as AddressInfo;
  return `ws://127.0.0.1:${port}/ws`;
}

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => ws.once('message', (d) => resolve(JSON.parse(d.toString()))));
}

function closeInfo(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) =>
    ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
}

afterEach(async () => {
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

  it('welcomes clients and answers ping', async () => {
    const url = await start();
    const ws = new WebSocket(url);
    const welcome = await nextMessage(ws);
    expect(welcome.type).toBe('welcome');
    ws.send(JSON.stringify({ type: 'ping', id: 'p1' }));
    const pong = await nextMessage(ws);
    expect(pong).toMatchObject({ type: 'pong', id: 'p1' });
    ws.close();
  });

  it('rejects unknown events explicitly and invalid frames', async () => {
    const url = await start();
    const ws = new WebSocket(url);
    await nextMessage(ws);
    ws.send(JSON.stringify({ type: 'message.send', id: 'm1', data: { text: 'hi' } }));
    expect(await nextMessage(ws)).toMatchObject({
      type: 'error',
      data: { code: 'NOT_IMPLEMENTED' },
    });
    ws.send('not json');
    expect(await nextMessage(ws)).toMatchObject({ type: 'error', data: { code: 'INVALID_FRAME' } });
    ws.close();
  });

  it('enforces the per-instance connection limit', async () => {
    const url = await start();
    const a = new WebSocket(url);
    const b = new WebSocket(url);
    await Promise.all([nextMessage(a), nextMessage(b)]);
    const c = new WebSocket(url);
    const info = await closeInfo(c);
    expect(info.code).toBe(1013);
    a.close();
    b.close();
  });

  it('refuses unauthenticated connections outside development', async () => {
    const url = await start({ APP_ENV: 'production' });
    const ws = new WebSocket(url);
    const info = await closeInfo(ws);
    expect(info.code).toBe(4401);
  });

  it('drains connections with a reconnect hint', async () => {
    const url = await start();
    const ws = new WebSocket(url);
    await nextMessage(ws);
    const closed = closeInfo(ws);
    await gateway!.drain();
    expect((await closed).code).toBe(1012);
    const ready = await gateway!.app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(503);
  });
});
