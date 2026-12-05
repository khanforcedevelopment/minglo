import type { GiftTransaction, LiveJoin } from '@minglo/types';
import { MAX_BURSTS, burstSize, giftArt, useGiftFeed } from '@/lib/coins';
import { handleLiveEvent, useLiveRoom } from '@/lib/live';

jest.mock('@/lib/api', () => ({ api: { live: {}, coins: {}, gifts: {} } }));
jest.mock('@/lib/social', () => ({ useFlag: () => false }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid' }));

const gift = (streamId: string, coins = 10) => ({
  type: 'live.gift' as const,
  data: {
    streamId,
    giftId: 'g1',
    animation: 'rose',
    coins,
    senderId: 's1',
    senderName: 'Ali',
    recipientId: 'h1',
  },
});

describe('coins helpers', () => {
  beforeEach(() => {
    useLiveRoom.getState().reset();
    useGiftFeed.setState({ received: null, bursts: [] });
  });

  it('maps known and custom gift animations', () => {
    expect(giftArt('galaxy').icon).toBe('planet');
    expect(giftArt('admin_custom').icon).toBe('gift');
  });

  it('sizes bursts by value', () => {
    expect(burstSize(10)).toBe('small');
    expect(burstSize(500)).toBe('medium');
    expect(burstSize(10000)).toBe('large');
  });

  it('queues live gifts only for the room on screen, capped', () => {
    useLiveRoom.getState().enter({
      stream: {
        id: 'room',
        status: 'live',
        viewerCount: 0,
        likeCount: 0,
        guests: [],
        commentsEnabled: true,
        endReason: null,
      },
    } as unknown as LiveJoin);
    handleLiveEvent(gift('other'));
    expect(useGiftFeed.getState().bursts).toHaveLength(0);
    for (let i = 0; i < MAX_BURSTS + 3; i += 1) handleLiveEvent(gift('room', i));
    const bursts = useGiftFeed.getState().bursts;
    expect(bursts).toHaveLength(MAX_BURSTS);
    expect(new Set(bursts.map((b) => b.seq)).size).toBe(MAX_BURSTS);
    useGiftFeed.getState().shiftBurst();
    expect(useGiftFeed.getState().bursts).toHaveLength(MAX_BURSTS - 1);
    useLiveRoom.getState().reset();
    expect(useGiftFeed.getState().bursts).toHaveLength(0);
  });

  it('keeps the latest received gift for the toast', () => {
    const g = { id: 't1' } as GiftTransaction;
    useGiftFeed.getState().showReceived(g);
    expect(useGiftFeed.getState().received).toBe(g);
  });
});
