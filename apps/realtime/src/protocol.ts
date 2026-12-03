/**
 * Realtime wire protocol (v1). Every frame is JSON: { type, id?, data? }.
 * Messaging events arrive in Phase 7; unknown types get an explicit error,
 * never a silent success.
 */
export type ClientFrame =
  { type: 'ping'; id?: string } | { type: string; id?: string; data?: unknown };

export type ServerFrame =
  | { type: 'welcome'; data: { connectionId: string; heartbeatMs: number; protocol: 1 } }
  | { type: 'pong'; id?: string; data: { serverTime: string } }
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
