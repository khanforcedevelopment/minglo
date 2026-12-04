import type { ChatMessage, Conversation, ConversationPage } from '@minglo/types';
import { STICKER_IDS } from '@minglo/validation';
import { type InfiniteData, QueryClient } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import type { TFunction } from 'i18next';
import { MessageBubble } from '@/components/chat/MessageBubble';
import en from '@/i18n/locales/en';
import { api } from '@/lib/api';
import {
  MESSAGING_KEY,
  RealtimeConnection,
  conversationKey,
  flattenMessages,
  formatDuration,
  handleRealtimeEvent,
  isMuted,
  messagePreview,
  messagesKey,
  upsertMessages,
  useRealtimeState,
  type MessagesData,
} from '@/lib/messaging';
import { routeForNotification } from '@/lib/push';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('expo-notifications', () => ({ AndroidImportance: { HIGH: 4 } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-audio', () => ({}));
jest.mock('expo-video', () => ({}));
jest.mock('@/lib/api', () => ({
  api: { messaging: { receipts: jest.fn(() => Promise.resolve()), messages: jest.fn() } },
  useAppConfig: () => ({ data: undefined }),
}));

const t = ((k: string) => k) as unknown as TFunction;
const CONV = '0190a1b2-0000-7000-8000-0000000000c1';

const msg = (seq: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${seq}`,
  conversationId: CONV,
  seq,
  senderId: 'peer',
  kind: 'text',
  body: `hello ${seq}`,
  sticker: null,
  media: null,
  replyTo: null,
  reactions: [],
  mine: false,
  deleted: false,
  createdAt: new Date(2026, 11, 4, 12, seq).toISOString(),
  ...over,
});

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  id: CONV,
  peer: {
    userId: 'peer',
    displayName: 'Hina',
    verified: true,
    photoUrl: null,
    activity: 'online',
    available: true,
  },
  origin: 'match',
  lastMessage: null,
  lastSeq: 3,
  unreadCount: 2,
  archived: false,
  mutedUntil: null,
  peerReadSeq: 1,
  peerDeliveredSeq: 2,
  canMessage: true,
  ...over,
});

function seeded(qc: QueryClient, items: ChatMessage[]) {
  qc.setQueryData<MessagesData>(messagesKey(CONV), {
    pages: [{ items, nextBefore: null, hasMore: false }],
    pageParams: [undefined],
  });
}

describe('message cache', () => {
  it('upserts new messages, replaces existing ones and lists newest first', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    seeded(qc, [msg(1), msg(2)]);
    upsertMessages(qc, CONV, [
      msg(3),
      msg(1, { body: 'edited', reactions: [{ emoji: '🔥', userId: 'me' }] }),
    ]);
    const list = flattenMessages(qc.getQueryData(messagesKey(CONV)));
    expect(list.map((m) => m.seq)).toEqual([3, 2, 1]);
    expect(list[2]!.body).toBe('edited');
    // The same message twice (socket + HTTP response) is stored once.
    upsertMessages(qc, CONV, [msg(3)]);
    expect(flattenMessages(qc.getQueryData(messagesKey(CONV)))).toHaveLength(3);
  });

  it('applies receipts and typing events, and acknowledges delivery', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    seeded(qc, [msg(1)]);
    qc.setQueryData(conversationKey(CONV), conversation());
    qc.setQueryData<InfiniteData<ConversationPage>>([...MESSAGING_KEY, 'list', {}], {
      pages: [{ items: [conversation()], nextCursor: null }],
      pageParams: [undefined],
    });

    handleRealtimeEvent(
      qc,
      {
        type: 'receipt',
        data: { conversationId: CONV, userId: 'peer', deliveredSeq: 3, readSeq: 3 },
      },
      'me',
    );
    expect(qc.getQueryData<Conversation>(conversationKey(CONV))?.peerReadSeq).toBe(3);
    const listed = qc.getQueryData<InfiniteData<ConversationPage>>([...MESSAGING_KEY, 'list', {}]);
    expect(listed?.pages[0]?.items[0]?.peerDeliveredSeq).toBe(3);

    // Read receipts turned off: delivery still moves, read state does not.
    handleRealtimeEvent(
      qc,
      {
        type: 'receipt',
        data: { conversationId: CONV, userId: 'peer', deliveredSeq: 4, readSeq: null },
      },
      'me',
    );
    expect(qc.getQueryData<Conversation>(conversationKey(CONV))?.peerReadSeq).toBe(3);

    handleRealtimeEvent(
      qc,
      { type: 'typing', data: { conversationId: CONV, userId: 'peer', typing: true } },
      'me',
    );
    expect(useRealtimeState.getState().typing[CONV]).toBe(true);
    handleRealtimeEvent(qc, { type: 'message.new', data: msg(2) }, 'me');
    expect(useRealtimeState.getState().typing[CONV]).toBeUndefined();
    expect(api.messaging.receipts).toHaveBeenCalledWith(CONV, { deliveredSeq: 2 });
  });
});

describe('realtime connection', () => {
  class FakeSocket {
    static all: FakeSocket[] = [];
    readyState = 0;
    sent: string[] = [];
    onopen?: () => void;
    onmessage?: (e: { data: unknown }) => void;
    onclose?: (e: { code?: number }) => void;
    onerror?: () => void;
    constructor(public url: string) {
      FakeSocket.all.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    receive(frame: unknown) {
      this.onmessage?.({ data: JSON.stringify(frame) });
    }
  }

  beforeEach(() => {
    jest.useFakeTimers();
    FakeSocket.all = [];
  });
  afterEach(() => jest.useRealTimers());

  it('authenticates in the first frame, forwards events and reconnects with backoff', () => {
    const events: string[] = [];
    const states: [boolean, boolean][] = [];
    const conn = new RealtimeConnection(
      'ws://rt.test',
      (e) => events.push(e.type),
      (connected, reconnected) => states.push([connected, reconnected]),
      (url) => new FakeSocket(url) as unknown as WebSocket,
    );
    conn.start('token-1');
    const first = FakeSocket.all[0]!;
    expect(first.url).toBe('ws://rt.test/ws');
    first.open();
    expect(JSON.parse(first.sent[0]!)).toEqual({ type: 'auth', data: { accessToken: 'token-1' } });
    first.receive({ type: 'welcome', data: {} });
    first.receive({ type: 'typing', data: { conversationId: CONV, userId: 'p', typing: true } });
    first.receive({ type: 'unknown.event', data: {} });
    expect(events).toEqual(['typing']);
    expect(conn.send({ type: 'typing', data: {} })).toBe(true);

    first.onclose?.({ code: 1012 });
    expect(FakeSocket.all).toHaveLength(1);
    jest.advanceTimersByTime(3_000);
    const second = FakeSocket.all[1]!;
    second.open();
    second.receive({ type: 'welcome', data: {} });
    // The second welcome is flagged as a reconnect so the app resyncs.
    expect(states).toEqual([
      [true, false],
      [false, false],
      [true, true],
    ]);

    // A refused token does not loop.
    second.onclose?.({ code: 4401 });
    jest.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(2);
    conn.stop();
  });
});

describe('helpers', () => {
  it('builds previews that never reveal hidden media', () => {
    expect(messagePreview({ kind: 'photo', preview: null }, t)).toBe('chat.kind.photo');
    expect(messagePreview({ kind: 'text', preview: 'hi' }, t)).toBe('hi');
    expect(messagePreview({ kind: 'text', preview: null }, t)).toBe('chat.deleted');
    expect(formatDuration(65_400)).toBe('1:05');
    expect(isMuted(null)).toBe(false);
    expect(isMuted('9999-12-31T00:00:00Z')).toBe(true);
    expect(isMuted('2020-01-01T00:00:00Z')).toBe(false);
  });

  it('routes notification taps without needing message content', () => {
    expect(routeForNotification({ type: 'message', conversationId: 'c1' })).toBe('/chat/c1');
    expect(routeForNotification({ type: 'match', userId: 'u' })).toBe('/matches');
    expect(routeForNotification({ type: 'message_request' })).toBe('/connections');
    expect(routeForNotification({ type: 'call', callId: 'k1' })).toBe('/call/k1');
    expect(routeForNotification({ type: 'missed_call', callId: 'k1' })).toBe('/calls');
    expect(routeForNotification({ type: 'other' })).toBeNull();
  });

  it('has a caption for every sticker', () => {
    for (const id of STICKER_IDS) expect(en.chat.stickers[id]).toBeTruthy();
  });
});

describe('MessageBubble', () => {
  const wrap = async (ui: React.ReactElement) => {
    await render(<ThemeProvider>{ui}</ThemeProvider>);
  };

  it('shows text, read ticks and reactions', async () => {
    await wrap(
      <MessageBubble
        message={msg(1, {
          mine: true,
          senderId: 'me',
          reactions: [{ emoji: '❤️', userId: 'peer' }],
        })}
        tick="read"
      />,
    );
    expect(screen.getByText('hello 1')).toBeTruthy();
    expect(screen.getByText('❤️')).toBeTruthy();
    expect(screen.getByLabelText('chat.status.read')).toBeTruthy();
  });

  it('hides media until it is approved', async () => {
    await wrap(
      <MessageBubble
        message={msg(2, {
          kind: 'photo',
          body: null,
          media: { url: null, width: 10, height: 10, durationMs: null, status: 'pending' },
        })}
        tick={null}
      />,
    );
    expect(screen.getByText('chat.mediaPending')).toBeTruthy();
  });

  it('shows deleted messages without their content', async () => {
    await wrap(<MessageBubble message={msg(3, { deleted: true, body: null })} tick={null} />);
    expect(screen.getByText('chat.deleted')).toBeTruthy();
    expect(screen.queryByText('hello 3')).toBeNull();
  });
});
