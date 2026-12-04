/**
 * Realtime wire protocol (v1). Every frame is JSON: { type, id?, data? }.
 * Authentication: the first frame must be `auth` with an API access token
 * (tokens are never put in the URL, which ends up in proxy logs). Sending
 * `auth` again with a fresh token extends the connection past expiry.
 *
 * Client events: `ping`, `typing` { conversationId, typing }, `live.join` and
 * `live.leave` { streamId } (room events for a live stream the API let you into).
 * Server events: `message.new`, `message.updated`, `receipt`, `typing`,
 * `conversation.updated` (see RealtimeEvent in @minglo/types). Messages are
 * sent over HTTP (durable, idempotent); this socket only notifies. Unknown
 * types get an explicit error, never a silent success.
 */
export type ClientFrame =
  { type: 'ping'; id?: string } | { type: string; id?: string; data?: unknown };

export type ServerFrame =
  | { type: 'hello'; data: { connectionId: string; authTimeoutMs: number; protocol: 1 } }
  | {
      type: 'welcome';
      id?: string;
      data: {
        connectionId: string;
        heartbeatMs: number;
        protocol: 1;
        userId: string;
        expiresAt: string;
      };
    }
  | { type: 'pong'; id?: string; data: { serverTime: string } }
  | { type: 'live.joined'; id?: string; data: { streamId: string } }
  | { type: 'error'; id?: string; data: { code: string; message: string } };

export const CLOSE_CODES = {
  normal: 1000,
  serviceRestart: 1012,
  tryAgainLater: 1013,
  invalidPayload: 1007,
  policyViolation: 1008,
  messageTooBig: 1009,
  unauthorized: 4401,
} as const;

export const MAX_FRAME_BYTES = 16 * 1024;

/** Clients must send { type: 'auth', data: { accessToken } } within this window. */
export const AUTH_TIMEOUT_MS = 10_000;

export function parseClientFrame(raw: string): ClientFrame | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      typeof (value as { type?: unknown }).type === 'string'
    ) {
      return value as ClientFrame;
    }
    return null;
  } catch {
    return null;
  }
}
