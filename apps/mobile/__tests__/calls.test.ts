import type { Call, CallJoin } from '@minglo/types';
import { QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  formatCallDuration,
  handleCallEvent,
  isMissed,
  qualityBars,
  useCallStore,
} from '@/lib/calls';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@/lib/api', () => ({ api: { calls: {} } }));
jest.mock('@/lib/social', () => ({ useFlag: () => false }));

const call = (over: Partial<Call> = {}): Call => ({
  id: 'call-1',
  conversationId: 'conv-1',
  kind: 'audio',
  status: 'ringing',
  direction: 'incoming',
  peerId: 'peer-1',
  createdAt: '2026-12-04T10:00:00.000Z',
  answeredAt: null,
  endedAt: null,
  durationSeconds: 0,
  endReason: null,
  ringSeconds: 45,
  ...over,
});

const push = router.push as jest.Mock;

beforeEach(() => {
  push.mockClear();
  useCallStore.setState({ join: null, calls: {} });
});

describe('call helpers', () => {
  it('formats durations', () => {
    expect(formatCallDuration(0)).toBe('0:00');
    expect(formatCallDuration(65)).toBe('1:05');
    expect(formatCallDuration(3723)).toBe('1:02:03');
    expect(formatCallDuration(-5)).toBe('0:00');
  });

  it('maps provider quality to signal bars', () => {
    expect(qualityBars(0)).toBe(0);
    expect(qualityBars(1)).toBe(4);
    expect(qualityBars(3)).toBe(2);
    expect(qualityBars(5)).toBe(0);
    expect(qualityBars(6)).toBe(0);
    expect(qualityBars(8)).toBe(0);
  });

  it('counts unanswered incoming calls as missed', () => {
    expect(isMissed(call({ status: 'missed' }))).toBe(true);
    expect(isMissed(call({ status: 'cancelled' }))).toBe(true);
    expect(isMissed(call({ status: 'declined' }))).toBe(false);
    expect(isMissed(call({ status: 'missed', direction: 'outgoing' }))).toBe(false);
  });
});

describe('handleCallEvent', () => {
  it('opens the ringing screen once for a new incoming call', () => {
    const qc = new QueryClient();
    handleCallEvent(qc, 'call.incoming', call());
    handleCallEvent(qc, 'call.incoming', call());
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith({ pathname: '/call/[id]', params: { id: 'call-1' } });
  });

  it('does not interrupt a call already in progress', () => {
    const qc = new QueryClient();
    const join = {
      call: call({ id: 'other', status: 'accepted' }),
      rtc: {
        provider: 'agora',
        appId: 'a',
        channel: 'c',
        uid: 1,
        peerUid: 2,
        token: 't',
        expiresAt: '',
      },
    } as CallJoin;
    useCallStore.getState().setJoin(join);
    handleCallEvent(qc, 'call.incoming', call());
    expect(push).not.toHaveBeenCalled();
  });

  it('updates the active call and refreshes history when a call closes', () => {
    const qc = new QueryClient();
    const spy = jest.spyOn(qc, 'invalidateQueries');
    const join = {
      call: call({ direction: 'outgoing' }),
      rtc: {
        provider: 'agora',
        appId: 'a',
        channel: 'c',
        uid: 1,
        peerUid: 2,
        token: 't',
        expiresAt: '',
      },
    } as CallJoin;
    useCallStore.getState().setJoin(join);
    handleCallEvent(qc, 'call.updated', call({ direction: 'outgoing', status: 'declined' }));
    expect(useCallStore.getState().join?.call.status).toBe('declined');
    expect(spy).toHaveBeenCalledWith({ queryKey: ['calls', 'list'] });
    expect(push).not.toHaveBeenCalled();
  });
});
