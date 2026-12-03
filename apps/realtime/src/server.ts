import { randomUUID } from 'node:crypto';
import websocket from '@fastify/websocket';
import type { RealtimeEnv } from '@minglo/config';
import type { Logger } from '@minglo/observability';
import type { HealthResponse, ReadinessResponse } from '@minglo/types';
import Fastify, { type FastifyInstance } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import type { SocketAuthenticator, SocketPrincipal } from './auth';
import {
  AUTH_TIMEOUT_MS,
  CLOSE_CODES,
  MAX_FRAME_BYTES,
  type ServerFrame,
  parseClientFrame,
} from './protocol';

/** Minimal Redis surface used by the gateway (eases testing). */
export interface PresenceStore {
  ping(): Promise<string>;
  hset(key: string, field: string, value: string): Promise<number>;
  hdel(key: string, ...fields: string[]): Promise<number>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
}

/** Per-user "online" marker read by the API. Refreshed every heartbeat, expires on its own. */
export const userPresenceKey = (userId: string) => `presence:user:${userId}`;

export const INSTANCES_KEY = 'realtime:instances';

interface Client {
  id: string;
  socket: WebSocket;
  isAlive: boolean;
  principal: SocketPrincipal | null;
  authTimer?: NodeJS.Timeout;
}

export interface GatewayDeps {
  env: Pick<
    RealtimeEnv,
    'APP_ENV' | 'APP_VERSION' | 'REALTIME_MAX_CONNECTIONS' | 'REALTIME_HEARTBEAT_MS'
  >;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  presence: PresenceStore;
  auth: SocketAuthenticator;
  instanceId?: string;
  authTimeoutMs?: number;
}

export interface Gateway {
  app: FastifyInstance;
  connectionCount(): number;
  /** Stops accepting connections and asks clients to reconnect elsewhere. */
  drain(): Promise<void>;
}

export async function createGateway(deps: GatewayDeps): Promise<Gateway> {
  const { env, logger, presence } = deps;
  const instanceId = deps.instanceId ?? `rt-${randomUUID()}`;
  const startedAt = Date.now();
  const clients = new Map<string, Client>();
  let draining = false;

  const app = Fastify({ logger: false, trustProxy: true });
  await app.register(websocket, { options: { maxPayload: MAX_FRAME_BYTES } });

  const send = (socket: WebSocket, frame: ServerFrame) => {
    // Backpressure: skip non-critical frames for clients that are not reading.
    if (socket.bufferedAmount > 1_000_000) {
      socket.close(CLOSE_CODES.tryAgainLater, 'backpressure');
      return;
    }
    socket.send(JSON.stringify(frame));
  };

  const presenceTtl = Math.ceil((env.REALTIME_HEARTBEAT_MS * 2.5) / 1000);
  const markOnline = (userIds: Iterable<string>) =>
    Promise.all(
      [...new Set(userIds)].map((id) => presence.set(userPresenceKey(id), '1', 'EX', presenceTtl)),
    );

  const publishPresence = async () => {
    try {
      await markOnline(
        [...clients.values()].flatMap((c) => (c.principal ? [c.principal.userId] : [])),
      );
      await presence.hset(
        INSTANCES_KEY,
        instanceId,
        JSON.stringify({ connections: clients.size, updatedAt: new Date().toISOString() }),
      );
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'presence publish failed');
    }
  };

  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'realtime',
    version: env.APP_VERSION,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  }));

  app.get('/ready', async (_req, reply): Promise<ReadinessResponse> => {
    const checks: ReadinessResponse['checks'] = {};
    const started = Date.now();
    try {
      await presence.ping();
      checks.redis = { status: 'up', latencyMs: Date.now() - started };
    } catch (err) {
      checks.redis = { status: 'down', error: (err as Error).message };
    }
    if (draining) checks.lifecycle = { status: 'down', error: 'draining' };
    const ready = Object.values(checks).every((c) => c.status === 'up');
    void reply.status(ready ? 200 : 503);
    return {
      status: ready ? 'ready' : 'not_ready',
      service: 'realtime',
      checks,
      timestamp: new Date().toISOString(),
    };
  });

  const authTimeoutMs = deps.authTimeoutMs ?? AUTH_TIMEOUT_MS;

  const authenticate = async (client: Client, token: unknown, frameId?: string) => {
    const principal =
      typeof token === 'string' && token.length < 4096 ? await deps.auth.verify(token) : null;
    if (!principal || (client.principal && client.principal.userId !== principal.userId)) {
      client.socket.close(CLOSE_CODES.unauthorized, 'authentication failed');
      return;
    }
    clearTimeout(client.authTimer);
    client.principal = principal;
    // Close at token expiry unless the client re-authenticates with a fresh token.
    const msLeft = principal.exp * 1000 - Date.now();
    client.authTimer = setTimeout(
      () => client.socket.close(CLOSE_CODES.unauthorized, 'token expired'),
      msLeft,
    );
    client.authTimer.unref();
    void markOnline([principal.userId]).catch(() => undefined);
    send(client.socket, {
      type: 'welcome',
      id: frameId,
      data: {
        connectionId: client.id,
        heartbeatMs: env.REALTIME_HEARTBEAT_MS,
        protocol: 1,
        userId: principal.userId,
        expiresAt: new Date(principal.exp * 1000).toISOString(),
      },
    });
  };

  app.get('/ws', { websocket: true }, (socket: WebSocket) => {
    if (draining) {
      socket.close(CLOSE_CODES.serviceRestart, 'draining');
      return;
    }
    if (clients.size >= env.REALTIME_MAX_CONNECTIONS) {
      socket.close(CLOSE_CODES.tryAgainLater, 'instance at capacity');
      return;
    }

    const client: Client = { id: randomUUID(), socket, isAlive: true, principal: null };
    clients.set(client.id, client);
    client.authTimer = setTimeout(() => {
      if (!client.principal) socket.close(CLOSE_CODES.unauthorized, 'authentication required');
    }, authTimeoutMs);
    client.authTimer.unref();
    send(socket, {
      type: 'hello',
      data: { connectionId: client.id, authTimeoutMs, protocol: 1 },
    });

    socket.on('pong', () => {
      client.isAlive = true;
    });

    socket.on('message', (raw: RawData, isBinary: boolean) => {
      client.isAlive = true;
      if (isBinary) {
        socket.close(CLOSE_CODES.invalidPayload, 'binary frames not supported');
        return;
      }
      const frame = parseClientFrame(raw.toString());
      if (!frame) {
        send(socket, {
          type: 'error',
          data: { code: 'INVALID_FRAME', message: 'Frames must be JSON with a type' },
        });
        return;
      }
      if (frame.type === 'auth') {
        const data = (frame as { data?: { accessToken?: unknown } }).data;
        void authenticate(client, data?.accessToken, frame.id);
        return;
      }
      if (!client.principal) {
        send(socket, {
          type: 'error',
          id: frame.id,
          data: { code: 'AUTH_REQUIRED', message: 'Send an auth frame first' },
        });
        return;
      }
      if (frame.type === 'ping') {
        send(socket, {
          type: 'pong',
          id: frame.id,
          data: { serverTime: new Date().toISOString() },
        });
        return;
      }
      // Never log frame contents — they may contain private messages.
      send(socket, {
        type: 'error',
        id: frame.id,
        data: { code: 'NOT_IMPLEMENTED', message: `Event "${frame.type}" is not available yet` },
      });
    });

    socket.on('close', () => {
      clearTimeout(client.authTimer);
      clients.delete(client.id);
      const userId = client.principal?.userId;
      // Last socket for this user on this instance: go offline now (other instances
      // re-mark the user on their next heartbeat if still connected there).
      if (userId && ![...clients.values()].some((c) => c.principal?.userId === userId)) {
        void presence.del(userPresenceKey(userId)).catch(() => undefined);
      }
    });
    socket.on('error', (err: Error) => {
      logger.warn({ err: err.message }, 'socket error');
    });
  });

  /** Disconnects sockets whose session was revoked (logout, suspension, password change). */
  const enforceRevocations = async () => {
    const authed = [...clients.values()].filter((c) => c.principal);
    if (authed.length === 0) return;
    try {
      const revoked = await deps.auth.revoked(authed.map((c) => c.principal!));
      for (const c of authed) {
        if (revoked.has(c.principal!.sessionId))
          c.socket.close(CLOSE_CODES.unauthorized, 'session revoked');
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'revocation sweep failed');
    }
  };

  // Heartbeat: terminate connections that missed a ping cycle (dead mobile networks).
  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      if (!client.isAlive) {
        client.socket.terminate();
        clients.delete(client.id);
        continue;
      }
      client.isAlive = false;
      client.socket.ping();
    }
    void publishPresence();
    void enforceRevocations();
  }, env.REALTIME_HEARTBEAT_MS);
  heartbeat.unref();

  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    try {
      await presence.hdel(INSTANCES_KEY, instanceId);
    } catch {
      // best effort
    }
  });

  return {
    app,
    connectionCount: () => clients.size,
    drain: async () => {
      draining = true;
      for (const client of clients.values()) {
        client.socket.close(CLOSE_CODES.serviceRestart, 'server restarting, please reconnect');
      }
      clients.clear();
    },
  };
}
