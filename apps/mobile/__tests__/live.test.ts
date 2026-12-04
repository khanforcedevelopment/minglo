import type { LiveComment, LiveJoin } from '@minglo/types';
import { createHeartBatcher, formatCount, handleLiveEvent, useLiveRoom } from '@/lib/live';

jest.mock('@/lib/api', () => ({ api: { live: {} } }));
jest.mock('@/lib/social', () => ({ useFlag: () => false }));

const STREAM = 'stream-1';
const person = { userId: 'u1', displayName: 'Sana', verified: false, photoUrl: null };
const join = (): LiveJoin => ({
  stream: {
    id: STREAM,
    title: 'Chai and chat',
    status: 'live',
    countryCode: 'PK',
    host: person,
    hostUid: 5,
    guests: [],
    viewerCount: 3,
    likeCount: 10,
    commentCount: 0,
    commentsEnabled: true,
    startedAt: '2026-12-04T10:00:00.000Z',
    endedAt: null,
    endReason: null,
    following: false,
  },
  role: 'viewer',
  muted: false,
  rtc: {
    provider: 'agora',
    appId: 'a',
    channel: 'c',
    uid: 9,
    publisher: false,
    token: 't',
    expiresAt: '',
  },
});
const comment = (id: string, streamId = STREAM): LiveComment => ({
  id,
  streamId,
  user: person,
  body: `hi ${id}`,
  createdAt: '2026-12-04T10:00:00.000Z',
});

beforeEach(() => useLiveRoom.getState().enter(join()));

describe('live room events', () => {
  it('adds comments once, ignores other rooms and hides removed ones', () => {
    handleLiveEvent({ type: 'live.comment', data: comment('c1') });
    handleLiveEvent({ type: 'live.comment', data: comment('c1') });
    handleLiveEvent({ type: 'live.comment', data: comment('c2', 'other') });
    expect(useLiveRoom.getState().comments.map((c) => c.id)).toEqual(['c1']);
    handleLiveEvent({ type: 'live.comment.hidden', data: { streamId: STREAM, commentId: 'c1' } });
    expect(useLiveRoom.getState().comments).toEqual([]);
  });

  it('keeps only the latest comments on screen', () => {
    for (let i = 0; i < 100; i += 1)
      handleLiveEvent({ type: 'live.comment', data: comment(`c${i}`) });
    const ids = useLiveRoom.getState().comments.map((c) => c.id);
    expect(ids).toHaveLength(80);
    expect(ids.at(-1)).toBe('c99');
  });

  it('counts hearts, viewers, guests and the end of the stream', () => {
    handleLiveEvent({ type: 'live.likes', data: { streamId: STREAM, count: 20 } });
    expect(useLiveRoom.getState()).toMatchObject({ likeCount: 30, heartTick: 8 });
    handleLiveEvent({
      type: 'live.stats',
      data: { streamId: STREAM, viewerCount: 42, likeCount: 25 },
    });
    expect(useLiveRoom.getState()).toMatchObject({ viewerCount: 42, likeCount: 30 });
    handleLiveEvent({
      type: 'live.guests',
      data: { streamId: STREAM, guests: [{ ...person, uid: 7 }] },
    });
    expect(useLiveRoom.getState().guests).toHaveLength(1);
    handleLiveEvent({
      type: 'live.ended',
      data: { streamId: STREAM, status: 'terminated', endReason: 'moderator' },
    });
    expect(useLiveRoom.getState().ended).toEqual({ status: 'terminated', endReason: 'moderator' });
  });

  it('records the host’s decisions for this viewer', () => {
    handleLiveEvent({
      type: 'live.guestDecision',
      data: { streamId: STREAM, requestId: 'r1', status: 'accepted' },
    });
    handleLiveEvent({ type: 'live.moderated', data: { streamId: STREAM, action: 'remove' } });
    expect(useLiveRoom.getState()).toMatchObject({
      guestDecision: 'accepted',
      moderation: 'remove',
    });
  });
});

describe('live helpers', () => {
  it('batches heart taps into one request', () => {
    jest.useFakeTimers();
    const send = jest.fn(() => Promise.resolve());
    const batch = createHeartBatcher(send, 1000);
    for (let i = 0; i < 7; i += 1) batch.tap();
    expect(send).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(send).toHaveBeenCalledWith(7);
    for (let i = 0; i < 50; i += 1) batch.tap();
    expect(send).toHaveBeenLastCalledWith(50);
    batch.flush();
    expect(send).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('formats counts', () => {
    expect(formatCount(950)).toBe('950');
    expect(formatCount(1200)).toBe('1.2K');
    expect(formatCount(25_000)).toBe('25K');
    expect(formatCount(3_400_000)).toBe('3.4M');
  });
});
