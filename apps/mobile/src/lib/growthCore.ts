/** Pure helpers for invites and onboarding analytics (no native modules, easy to test). */

const CODE_RE = /^[A-Z2-9]{6,12}$/;

/** Normalises a typed or scanned invite code; null when it cannot be one. */
export function normalizeInviteCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/**
 * Pulls an invite code out of anything a person might share or scan:
 * `https://<domain>/i/CODE`, `minglo://invite/CODE`, or the bare code.
 */
export function inviteCodeFromText(text: string): string | null {
  const t = text.trim();
  const m = /(?:\/i\/|invite\/)([A-Za-z2-9]{6,12})(?:[/?#]|$)/.exec(t);
  return normalizeInviteCode(m ? m[1] : t);
}

export interface QueuedEvent {
  name: string;
  occurredAt: string;
  properties: Record<string, string | number | boolean>;
}

/** Small in-memory batch: flushes at `max` events; older events drop past `cap`. */
export function createEventQueue(
  send: (events: QueuedEvent[]) => Promise<unknown>,
  max = 10,
  cap = 50,
) {
  let queue: QueuedEvent[] = [];
  const flush = async () => {
    if (queue.length === 0) return;
    const batch = queue.slice(0, 20);
    queue = queue.slice(batch.length);
    await send(batch).catch(() => undefined);
  };
  return {
    add(name: string, properties: QueuedEvent['properties'] = {}) {
      queue = [...queue, { name, occurredAt: new Date().toISOString(), properties }].slice(-cap);
      if (queue.length >= max) void flush();
    },
    flush,
    size: () => queue.length,
  };
}
