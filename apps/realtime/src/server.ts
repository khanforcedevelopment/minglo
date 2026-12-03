import { randomUUID } from 'node:crypto';
import websocket from '@fastify/websocket';
import type { RealtimeEnv } from '@minglo/config';
import type { Logger } from '@minglo/observability';
import type { HealthResponse, ReadinessResponse } from '@minglo/types';
import Fastify, { type FastifyInstance } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import { CLOSE_CODES, MAX_FRAME_BYTES, type ServerFrame, parseClientFrame } from './protocol';

/** Minimal Redis surface used by the gateway (eases testing). */
export interface PresenceStore {
  ping(): Promise<string>;
  hset(key: string, field: string, value: string): Promise<number>;
  hdel(key: string, ...fields: string[]): Promise<number>;
}

export const INSTANCES_KEY = 'realtime:instances';

interface Client {
  id: string;
  socket: WebSocket;
  isAlive: boolean;
  /** Phase 1 has no user auth; dev connections are explicitly anonymous. */
  principal: 'anonymous-dev';
}

export interface GatewayDeps {
  env: Pick<
    RealtimeEnv,
    'APP_ENV' | 'APP_VERSION' | 'REALTIME_MAX_CONNECTIONS' | 'REALTIME_HEARTBEAT_MS'
  >;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  presence: PresenceStore;
  instanceId?: string;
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

  const publishPresence = async () => {
    try {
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

  app.get('/ws', { websocket: true }, (socket: WebSocket) => {
    if (draining) {
      socket.close(CLOSE_CODES.serviceRestart, 'draining');
      return;
    }
    if (env.APP_ENV !== 'development' && env.APP_ENV !== 'test') {
      // Authenticated connections arrive with Phase 2 (short-lived signed tickets).
      socket.close(CLOSE_CODES.unauthorized, 'authentication required');
      return;
    }
    if (clients.size >= env.REALTIME_MAX_CONNECTIONS) {
      socket.close(CLOSE_CODES.tryAgainLater, 'instance at capacity');
      return;
    }

    const client: Client = { id: randomUUID(), socket, isAlive: true, principal: 'anonymous-dev' };
    clients.set(client.id, client);
    send(socket, {
      type: 'welcome',
      data: { connectionId: client.id, heartbeatMs: env.REALTIME_HEARTBEAT_MS, protocol: 1 },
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
      clients.delete(client.id);
    });
    socket.on('error', (err: Error) => {
      logger.warn({ err: err.message }, 'socket error');
    });
  });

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
