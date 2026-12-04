import type { Call, CallJoin, CallKind } from '@minglo/types';
import type { QueryClient } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { create } from 'zustand';
import { api } from './api';
import { useFlag } from './social';

export const CALLS_KEY = ['calls'] as const;

/** Calls are offered when messaging is on and the server says calling is available here. */
export function useCallAvailability() {
  const messaging = useFlag('messaging.enabled');
  const q = useQuery({
    queryKey: [...CALLS_KEY, 'availability'],
    queryFn: api.calls.availability,
    enabled: messaging,
    staleTime: 5 * 60_000,
  });
  return {
    audio: messaging && q.data?.audio === true,
    video: messaging && q.data?.video === true,
    any: messaging && (q.data?.audio === true || q.data?.video === true),
  };
}

export const OPEN: Call['status'][] = ['ringing', 'accepted'];

interface CallState {
  /** RTC details for the call this device is in (or ringing out on). */
  join: CallJoin | null;
  /** Latest server view of calls this device knows about, by id. */
  calls: Record<string, Call>;
  setJoin: (join: CallJoin | null) => void;
  upsert: (call: Call) => void;
}

export const useCallStore = create<CallState>()((set) => ({
  join: null,
  calls: {},
  setJoin: (join) =>
    set((s) => ({ join, calls: join ? { ...s.calls, [join.call.id]: join.call } : s.calls })),
  upsert: (call) =>
    set((s) => ({
      calls: { ...s.calls, [call.id]: call },
      join: s.join && s.join.call.id === call.id ? { ...s.join, call } : s.join,
    })),
}));

/** Rings the other person and opens the call screen. */
export async function startCall(conversationId: string, kind: CallKind): Promise<void> {
  const join = await api.calls.start({ conversationId, kind });
  useCallStore.getState().setJoin(join);
  router.push({ pathname: '/call/[id]', params: { id: join.call.id } });
}

/** Realtime call events: an incoming call opens the ringing screen. */
export function handleCallEvent(
  qc: QueryClient,
  type: 'call.incoming' | 'call.updated',
  call: Call,
): void {
  const store = useCallStore.getState();
  const known = store.calls[call.id];
  store.upsert(call);
  if (!OPEN.includes(call.status)) void qc.invalidateQueries({ queryKey: [...CALLS_KEY, 'list'] });
  if (type === 'call.incoming' && call.status === 'ringing' && !known && !store.join) {
    router.push({ pathname: '/call/[id]', params: { id: call.id } });
  }
}

/** "1:05" or "1:02:03". */
export function formatCallDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Signal bars (0–4) from the provider's quality scale (1 excellent … 6 down). */
export function qualityBars(quality: number): number {
  if (quality <= 0 || quality > 6) return 0;
  return Math.max(0, 5 - quality);
}

/** True when a finished call should show as missed for this person. */
export function isMissed(call: Call): boolean {
  return call.direction === 'incoming' && (call.status === 'missed' || call.status === 'cancelled');
}
