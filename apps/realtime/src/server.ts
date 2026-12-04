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

/** Channel the API publishes a member's events to (see apps/api/src/messaging/sql.ts). */
export const userChannel = (userId: string) => `rt:u:${userId}`;
/** Set of members allowed to exchange typing signals in a conversation. */
export const conversationMembersKey = (conversationId: string) => `rt:conv:${conversationId}`;
/** Room channel of a live stream (comments, hearts, guests, stats). */
export const liveRoomChannel = (streamId: string) => `rt:live:${streamId}`;
/** Members the API let into a live stream (see apps/api/src/live/sql.ts). */
export const liveMembersKey = (streamId: string) => `rt:live:members:${streamId}`;
/** A socket can follow a few rooms at once (e.g. switching streams quickly). */
const MAX_ROOMS_PER_SOCKET = 3;

/**
 * Cross-instance delivery. Each gateway subscribes only to the channels of
 * members connected to it, so adding instances spreads the load. Pub/sub is a
 * notification path only: messages are stored by the API before they are
 * published, and devices resync by sequence number after reconnecting.
 */
export interface EventBus {
  subscribe(channel: string): Promise<unknown>;
  unsubscribe(channel: string): Promise<unknown>;
  onMessage(handler: (channel: string, message: string) => void): void;
  publish(channel: string, message: string): Promise<unknown>;
  members(key: string): Promise<string[]>;
  isMember(key: string, member: string): Promise<boolean>;
}

const TYPING_MIN_INTERVAL_MS = 1500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Client {
  id: string;
  socket: WebSocket;
  isAlive: boolean;
  principal: SocketPrincipal | null;
  authTimer?: NodeJS.Timeout;
  /** Last typing signal per conversation (simple per-socket throttle). */
  typingAt: Map<string, number>;
  /** Live rooms this socket is in. */
  rooms: Set<string>;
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
  /** Optional so the gateway can run without messaging (tests, early phases). */
  bus?: EventBus;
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
  /** userId -> local sockets, for delivering bus events. */
  const byUser = new Map<string, Set<Client>>();
  let draining = false;
  const bus = deps.bus;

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

  /** streamId -> local sockets in that live room. */
  const rooms = new Map<string, Set<Client>>();

  const deliver = (c: Client, message: string) => {
    if (c.socket.readyState !== c.socket.OPEN) return;
    if (c.socket.bufferedAmount > 1_000_000)
      c.socket.close(CLOSE_CODES.tryAgainLater, 'backpressure');
    else c.socket.send(message);
  };

  const leaveRoom = (client: Client, streamId: string) => {
    client.rooms.delete(streamId);
    const set = rooms.get(streamId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      rooms.delete(streamId);
      void bus?.unsubscribe(liveRoomChannel(streamId)).catch(() => undefined);
    }
  };

  bus?.onMessage((channel, message) => {
    if (channel.startsWith('rt:live:')) {
      const streamId = channel.slice(8);
      const local = rooms.get(streamId);
      if (!local) return;
      // The API removed someone: drop their sockets from the room here too.
      if (message.startsWith('{"type":"live.kick"')) {
        const userId = (JSON.parse(message) as { data?: { userId?: string } }).data?.userId;
        for (const c of [...local]) if (c.principal?.userId === userId) leaveRoom(c, streamId);
      }
      for (const c of local) deliver(c, message);
      if (message.startsWith('{"type":"live.ended"')) {
        for (const c of [...local]) leaveRoom(c, streamId);
      }
      return;
    }
    if (!channel.startsWith('rt:u:')) return;
    const local = byUser.get(channel.slice(5));
    if (!local) return;
    // The API already shaped the frame for this member; pass it through unchanged.
    for (const c of local) {
      if (c.socket.readyState === c.socket.OPEN) {
        if (c.socket.bufferedAmount > 1_000_000)
          c.socket.close(CLOSE_CODES.tryAgainLater, 'backpressure');
        else c.socket.send(message);
      }
    }
  });

  const attach = async (client: Client, userId: string) => {
    let set = byUser.get(userId);
    if (!set) {
      set = new Set();
      byUser.set(userId, set);
      await bus?.subscribe(userChannel(userId));
    }
    set.add(client);
  };

  const detach = (client: Client) => {
    for (const streamId of [...client.rooms]) leaveRoom(client, streamId);
    const userId = client.principal?.userId;
    if (!userId) return;
    const set = byUser.get(userId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      byUser.delete(userId);
      void bus?.unsubscribe(userChannel(userId)).catch(() => undefined);
    }
  };

  /** Relays a typing signal to the other member, only if both belong to the conversation. */
  const typing = async (client: Client, data: unknown, frameId?: string) => {
    const d = data as { conversationId?: unknown; typing?: unknown } | undefined;
    const conversationId = typeof d?.conversationId === 'string' ? d.conversationId : '';
    if (!bus || !UUID_RE.test(conversationId) || typeof d?.typing !== 'boolean') {
      send(client.socket, {
        type: 'error',
        id: frameId,
        data: { code: 'INVALID_FRAME', message: 'typing needs conversationId and typing' },
      });
      return;
    }
    const now = Date.now();
    if (d.typing && now - (client.typingAt.get(conversationId) ?? 0) < TYPING_MIN_INTERVAL_MS)
      return;
    client.typingAt.set(conversationId, d.typing ? now : 0);
    if (client.typingAt.size > 50) client.typingAt.clear();
    const userId = client.principal!.userId;
    const members = await bus
      .members(conversationMembersKey(conversationId))
      .catch((): string[] => []);
    if (!members.includes(userId)) {
      send(client.socket, {
        type: 'error',
        id: frameId,
        data: { code: 'FORBIDDEN', message: 'Not a member of this conversation' },
      });
      return;
    }
    const frame = JSON.stringify({
      type: 'typing',
      data: { conversationId, userId, typing: d.typing },
    });
    for (const other of members) {
      if (other !== userId) await bus.publish(userChannel(other), frame).catch(() => undefined);
    }
  };

  /** Joins a live room's event stream, only if the API let this member in. */
  const joinRoom = async (client: Client, data: unknown, frameId?: string) => {
    const streamId = (data as { streamId?: unknown } | undefined)?.streamId;
    if (!bus || typeof streamId !== 'string' || !UUID_RE.test(streamId)) {
      send(client.socket, {
        type: 'error',
        id: frameId,
        data: { code: 'INVALID_FRAME', message: 'live.join needs streamId' },
      });
      return;
    }
    const userId = client.principal!.userId;
    const allowed = await bus.isMember(liveMembersKey(streamId), userId).catch(() => false);
    if (!allowed) {
      send(client.socket, {
        type: 'error',
        id: frameId,
        data: { code: 'FORBIDDEN', message: 'Join the stream through the API first' },
      });
      return;
    }
    if (!client.rooms.has(streamId)) {
      if (client.rooms.size >= MAX_ROOMS_PER_SOCKET) {
        const oldest = client.rooms.values().next().value;
        if (oldest) leaveRoom(client, oldest);
      }
      let set = rooms.get(streamId);
      if (!set) {
        set = new Set();
        rooms.set(streamId, set);
        await bus.subscribe(liveRoomChannel(streamId));
      }
      set.add(client);
      client.rooms.add(streamId);
    }
    send(client.socket, { type: 'live.joined', id: frameId, data: { streamId } });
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
    try {
      await attach(client, principal.userId);
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'event subscription failed');
      client.socket.close(CLOSE_CODES.tryAgainLater, 'event bus unavailable');
      return;
    }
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

    const client: Client = {
      id: randomUUID(),
      socket,
      isAlive: true,
      principal: null,
      typingAt: new Map(),
      rooms: new Set(),
    };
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
      if (frame.type === 'typing') {
        void typing(client, (frame as { data?: unknown }).data, frame.id);
        return;
      }
      if (frame.type === 'live.join') {
        void joinRoom(client, (frame as { data?: unknown }).data, frame.id);
        return;
      }
      if (frame.type === 'live.leave') {
        const streamId = (frame as { data?: { streamId?: unknown } }).data?.streamId;
        if (typeof streamId === 'string') leaveRoom(client, streamId);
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
      detach(client);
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
        detach(client);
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
      for (const userId of byUser.keys()) {
        await bus?.unsubscribe(userChannel(userId)).catch(() => undefined);
      }
      byUser.clear();
      for (const streamId of rooms.keys()) {
        await bus?.unsubscribe(liveRoomChannel(streamId)).catch(() => undefined);
      }
      rooms.clear();
    },
  };
}
