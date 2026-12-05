import type {
  ChatMessage,
  Conversation,
  ConversationPage,
  MessageKind,
  MessagePage,
  RealtimeEvent,
} from '@minglo/types';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { api } from './api';
import { handleCallEvent } from './calls';
import { useGiftFeed } from './coins';
import { handleLiveEvent } from './live';
import { env } from './env';
import { useFlag } from './social';
import { useSession } from '@/stores/session';

export const MESSAGING_KEY = ['messaging'] as const;
export const messagesKey = (conversationId: string) =>
  [...MESSAGING_KEY, 'messages', conversationId] as const;
export const conversationKey = (conversationId: string) =>
  [...MESSAGING_KEY, 'conversation', conversationId] as const;

export type MessagesData = InfiniteData<MessagePage, number | undefined>;

/** Private messaging needs a signed-in member and the `messaging.enabled` flag. */
export function useMessagingEnabled(): boolean {
  return useFlag('messaging.enabled');
}

/** Conversations with unread messages, for the tab badge (0 when messaging is off). */
export function useUnreadCount(): number {
  const enabled = useMessagingEnabled();
  const unread = useQuery({
    queryKey: [...MESSAGING_KEY, 'unread'],
    queryFn: api.messaging.unread,
    enabled,
    staleTime: 60_000,
  });
  return enabled ? (unread.data?.conversations ?? 0) : 0;
}

/** All cached messages of a conversation, newest first (for an inverted list). */
export function flattenMessages(data: MessagesData | undefined): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const page of data?.pages ?? []) for (const m of page.items) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => b.seq - a.seq);
}

export function highestSeq(data: MessagesData | undefined): number {
  let max = 0;
  for (const page of data?.pages ?? []) for (const m of page.items) max = Math.max(max, m.seq);
  return max;
}

/**
 * Inserts or replaces messages in a conversation's cache. New messages go on
 * the newest page; existing ones are replaced wherever they are.
 */
export function upsertMessages(qc: QueryClient, conversationId: string, items: ChatMessage[]) {
  if (items.length === 0) return;
  qc.setQueryData<MessagesData>(messagesKey(conversationId), (data) => {
    if (!data || data.pages.length === 0) return data;
    const incoming = new Map(items.map((m) => [m.id, m]));
    const pages = data.pages.map((page) => ({
      ...page,
      items: page.items.map((m) => {
        const next = incoming.get(m.id);
        if (next) incoming.delete(m.id);
        return next ?? m;
      }),
    }));
    if (incoming.size > 0) {
      const first = pages[0]!;
      pages[0] = {
        ...first,
        items: [...first.items, ...incoming.values()].sort((a, b) => a.seq - b.seq),
      };
    }
    return { ...data, pages };
  });
}

/** Applies a change to a conversation in every inbox list and its detail cache. */
export function patchConversation(
  qc: QueryClient,
  id: string,
  change: (c: Conversation) => Conversation,
) {
  qc.setQueriesData<InfiniteData<ConversationPage>>(
    { queryKey: [...MESSAGING_KEY, 'list'] },
    (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((p) => ({
              ...p,
              items: p.items.map((c) => (c.id === id ? change(c) : c)),
            })),
          }
        : data,
  );
  qc.setQueryData<Conversation>(conversationKey(id), (c) => (c ? change(c) : c));
}

/** One-line preview for the inbox and reply quotes; never shows hidden media. */
export function messagePreview(
  m: { kind: MessageKind; preview?: string | null; body?: string | null },
  t: TFunction,
): string {
  const text = m.preview ?? m.body ?? null;
  switch (m.kind) {
    case 'text':
      return text ?? t('chat.deleted');
    case 'sticker':
      return t('chat.kind.sticker');
    case 'photo':
      return t('chat.kind.photo');
    case 'video':
      return t('chat.kind.video');
    case 'voice':
      return t('chat.kind.voice');
    default:
      return text ?? '';
  }
}

/** "0:42" style duration. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Typing indicators and the connection state (in memory only).

const TYPING_TTL_MS = 6_000;

interface RealtimeState {
  connected: boolean;
  /** Conversations where the peer is typing right now. */
  typing: Record<string, true>;
  setTyping: (conversationId: string, on: boolean) => void;
}

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

export const useRealtimeState = create<RealtimeState>()((set, get) => ({
  connected: false,
  typing: {},
  setTyping: (conversationId, on) => {
    const timer = typingTimers.get(conversationId);
    if (timer) clearTimeout(timer);
    typingTimers.delete(conversationId);
    // A lost "stopped typing" signal must not leave the indicator on forever.
    if (on) {
      typingTimers.set(
        conversationId,
        setTimeout(() => get().setTyping(conversationId, false), TYPING_TTL_MS),
      );
    }
    set((s) => {
      if (!!s.typing[conversationId] === on) return s;
      const typing = { ...s.typing };
      if (on) typing[conversationId] = true;
      else delete typing[conversationId];
      return { typing };
    });
  },
}));

export function usePeerTyping(conversationId: string): boolean {
  return useRealtimeState((s) => !!s.typing[conversationId]);
}

/** True while a conversation's notifications are muted. */
export function isMuted(mutedUntil: string | null, now = Date.now()): boolean {
  return !!mutedUntil && new Date(mutedUntil).getTime() > now;
}

// ---------------------------------------------------------------------------
// Realtime socket. It only notifies: every message is stored by the API first,
// and anything missed while offline is fetched again with `?after=<seq>`.

type Frame = { type: string; data?: unknown };

export class RealtimeConnection {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = true;
  private token: string | null = null;

  constructor(
    private readonly url: string,
    private readonly onEvent: (event: RealtimeEvent) => void,
    private readonly onState: (connected: boolean, reconnected: boolean) => void,
    private readonly makeSocket: (url: string) => WebSocket = (u) => new WebSocket(u),
  ) {}

  start(token: string) {
    this.stopped = false;
    this.token = token;
    if (this.ws) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.open();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.timer = null;
    this.pingTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000);
    this.onState(false, false);
  }

  send(frame: Frame): boolean {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  private open() {
    const ws = this.makeSocket(`${this.url.replace(/\/$/, '')}/ws`);
    this.ws = ws;
    let welcomed = false;
    ws.onopen = () => {
      if (this.token) ws.send(JSON.stringify({ type: 'auth', data: { accessToken: this.token } }));
    };
    ws.onmessage = (e: { data: unknown }) => {
      let frame: Frame;
      try {
        frame = JSON.parse(String(e.data)) as Frame;
      } catch {
        return;
      }
      if (frame.type === 'welcome') {
        const reconnected = this.attempts > 0 || welcomed;
        welcomed = true;
        this.attempts = 0;
        this.onState(true, reconnected);
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => this.send({ type: 'ping' }), 25_000);
        return;
      }
      if (
        frame.type === 'message.new' ||
        frame.type === 'message.updated' ||
        frame.type === 'receipt' ||
        frame.type === 'typing' ||
        frame.type === 'conversation.updated' ||
        frame.type === 'call.incoming' ||
        frame.type === 'call.updated' ||
        frame.type === 'gift.received' ||
        (frame.type.startsWith('live.') && frame.type !== 'live.joined')
      ) {
        this.onEvent(frame as RealtimeEvent);
      }
    };
    ws.onclose = (e: { code?: number }) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.onState(false, false);
      // 4401: the token was refused; wait for a new one instead of looping.
      if (this.stopped || e.code === 4401) return;
      this.attempts += 1;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(this.attempts, 5));
      this.timer = setTimeout(() => this.open(), delay * (0.75 + Math.random() * 0.5));
    };
    ws.onerror = () => undefined;
  }
}

let connection: RealtimeConnection | null = null;

/** Live rooms this device follows; re-joined after every reconnect. */
const liveRooms = new Set<string>();

/** Starts receiving a live room's comments, hearts and guests (the API join comes first). */
export function joinLiveRoom(streamId: string) {
  liveRooms.add(streamId);
  connection?.send({ type: 'live.join', data: { streamId } });
}

export function leaveLiveRoom(streamId: string) {
  liveRooms.delete(streamId);
  connection?.send({ type: 'live.leave', data: { streamId } });
}

/** Tells the peer we are (or stopped) typing; silently dropped when offline. */
export function sendTyping(conversationId: string, typing: boolean) {
  connection?.send({ type: 'typing', data: { conversationId, typing } });
}

const delivered = new Map<string, number>();

/** Acknowledges delivery of everything up to `seq` (best effort). */
export function markDelivered(conversationId: string, seq: number) {
  if ((delivered.get(conversationId) ?? 0) >= seq) return;
  delivered.set(conversationId, seq);
  void api.messaging.receipts(conversationId, { deliveredSeq: seq }).catch(() => undefined);
}

/** Fetches anything newer than what is cached for a conversation. */
export async function syncConversation(qc: QueryClient, conversationId: string) {
  const data = qc.getQueryData<MessagesData>(messagesKey(conversationId));
  if (!data) return;
  let after = highestSeq(data);
  for (let i = 0; i < 10; i += 1) {
    const page = await api.messaging.messages(conversationId, { after, limit: 100 });
    upsertMessages(qc, conversationId, page.items);
    if (!page.hasMore || page.items.length === 0) break;
    after = page.items[page.items.length - 1]!.seq;
  }
}

export function handleRealtimeEvent(qc: QueryClient, event: RealtimeEvent, myId: string | null) {
  switch (event.type) {
    case 'message.new': {
      const m = event.data;
      const cached = qc.getQueryData<MessagesData>(messagesKey(m.conversationId));
      const gap = cached && highestSeq(cached) < m.seq - 1;
      upsertMessages(qc, m.conversationId, [m]);
      if (gap) void syncConversation(qc, m.conversationId).catch(() => undefined);
      if (m.senderId && m.senderId !== myId) {
        useRealtimeState.getState().setTyping(m.conversationId, false);
        markDelivered(m.conversationId, m.seq);
      }
      void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
      void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'unread'] });
      break;
    }
    case 'message.updated':
      upsertMessages(qc, event.data.conversationId, [event.data]);
      break;
    case 'receipt': {
      const r = event.data;
      if (r.userId === myId) {
        void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'unread'] });
        void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
        break;
      }
      patchConversation(qc, r.conversationId, (c) => ({
        ...c,
        peerDeliveredSeq: Math.max(c.peerDeliveredSeq, r.deliveredSeq),
        peerReadSeq: r.readSeq === null ? c.peerReadSeq : Math.max(c.peerReadSeq ?? 0, r.readSeq),
      }));
      break;
    }
    case 'typing':
      if (event.data.userId !== myId) {
        useRealtimeState.getState().setTyping(event.data.conversationId, event.data.typing);
      }
      break;
    case 'call.incoming':
    case 'call.updated':
      handleCallEvent(qc, event.type, event.data);
      break;
    case 'live.comment':
    case 'live.comment.hidden':
    case 'live.stats':
    case 'live.likes':
    case 'live.guests':
    case 'live.settings':
    case 'live.ended':
    case 'live.guestRequest':
    case 'live.guestDecision':
    case 'live.moderated':
    case 'live.gift':
      handleLiveEvent(event);
      break;
    case 'gift.received':
      // Live gifts already animate in the room; the toast is for chat and profile gifts.
      if (event.data.context !== 'live') useGiftFeed.getState().showReceived(event.data);
      void qc.invalidateQueries({ queryKey: ['gifts', 'history'] });
      break;
    case 'conversation.updated': {
      const id = event.data.conversationId;
      void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
      void qc.invalidateQueries({ queryKey: conversationKey(id) });
      void qc.invalidateQueries({ queryKey: messagesKey(id) });
      break;
    }
  }
}

/** Keeps one realtime connection open while signed in with messaging enabled. */
export function useRealtimeMessaging() {
  const qc = useQueryClient();
  // Live rooms use the same socket, so it also runs when only Live is on.
  const messagingOn = useMessagingEnabled();
  const liveOn = useFlag('live.enabled');
  const enabled = messagingOn || liveOn;
  const token = useSession((s) => s.accessToken);
  const myId = useSession((s) => s.user?.id ?? null);

  useEffect(() => {
    if (!enabled) return;
    const conn = new RealtimeConnection(
      env.realtimeUrl,
      (event) => handleRealtimeEvent(qc, event, useSession.getState().user?.id ?? null),
      (connected, reconnected) => {
        useRealtimeState.setState({ connected });
        if (connected) {
          for (const streamId of liveRooms) conn.send({ type: 'live.join', data: { streamId } });
        }
        if (connected && reconnected) {
          // Catch up on everything missed while the socket was down.
          void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'list'] });
          void qc.invalidateQueries({ queryKey: [...MESSAGING_KEY, 'unread'] });
          for (const q of qc
            .getQueryCache()
            .findAll({ queryKey: [...MESSAGING_KEY, 'messages'] })) {
            const id = q.queryKey[2];
            if (typeof id === 'string') void syncConversation(qc, id).catch(() => undefined);
          }
        }
      },
    );
    connection = conn;
    const t = useSession.getState().accessToken;
    if (t) conn.start(t);
    const sub = AppState.addEventListener('change', (state) => {
      const current = useSession.getState().accessToken;
      if (state === 'active' && current) conn.start(current);
      else if (state === 'background') conn.stop();
    });
    return () => {
      sub.remove();
      conn.stop();
      if (connection === conn) connection = null;
    };
  }, [enabled, myId, qc]);

  useEffect(() => {
    if (enabled && token && connection) {
      if (!connection.send({ type: 'auth', data: { accessToken: token } })) connection.start(token);
    }
  }, [enabled, token]);
}
