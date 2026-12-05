import type {
  LiveComment,
  LiveEvent,
  LiveGuest,
  LiveGuestRequest,
  LiveJoin,
  LiveModerationAction,
  LiveStatus,
} from '@minglo/types';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from './api';
import { useGiftFeed } from './coins';
import { useFlag } from './social';

export const LIVE_KEY = ['live'] as const;
/** Comments kept on screen; older ones scroll away. */
export const MAX_COMMENTS = 80;

/** Live is offered when the flag is on; the server says whether this person may watch or host. */
export function useLiveAvailability() {
  const enabled = useFlag('live.enabled');
  const q = useQuery({
    queryKey: [...LIVE_KEY, 'availability'],
    queryFn: api.live.availability,
    enabled,
    staleTime: 60_000,
  });
  return {
    enabled,
    loading: enabled && q.isLoading,
    watch: enabled && q.data?.watch === true,
    host: enabled && q.data?.host === true,
    reason: enabled ? (q.data?.reason ?? null) : 'disabled',
  };
}

interface LiveRoomState {
  streamId: string | null;
  join: LiveJoin | null;
  comments: LiveComment[];
  viewerCount: number;
  likeCount: number;
  guests: LiveGuest[];
  commentsEnabled: boolean;
  ended: { status: LiveStatus; endReason: string | null } | null;
  /** Grows with every heart received, so the screen can float one per step. */
  heartTick: number;
  pendingRequests: LiveGuestRequest[];
  /** What the host or a moderator just did to this viewer. */
  moderation: LiveModerationAction | null;
  /** The host's answer to this viewer's guest request. */
  guestDecision: LiveGuestRequest['status'] | null;
  enter: (join: LiveJoin) => void;
  reset: () => void;
  setComments: (comments: LiveComment[]) => void;
  setJoin: (join: LiveJoin) => void;
}

const empty = {
  streamId: null,
  join: null,
  comments: [],
  viewerCount: 0,
  likeCount: 0,
  guests: [],
  commentsEnabled: true,
  ended: null,
  heartTick: 0,
  pendingRequests: [],
  moderation: null,
  guestDecision: null,
};

export const useLiveRoom = create<LiveRoomState>()((set) => ({
  ...empty,
  enter: (join) =>
    set({
      ...empty,
      streamId: join.stream.id,
      join,
      viewerCount: join.stream.viewerCount,
      likeCount: join.stream.likeCount,
      guests: join.stream.guests,
      commentsEnabled: join.stream.commentsEnabled,
      ended:
        join.stream.status === 'live'
          ? null
          : { status: join.stream.status, endReason: join.stream.endReason },
    }),
  reset: () => {
    useGiftFeed.getState().clearBursts();
    set(empty);
  },
  setComments: (comments) => set({ comments: comments.slice(-MAX_COMMENTS) }),
  setJoin: (join) => set({ join }),
}));

/** Applies a realtime live event to the room on screen (events for other rooms are ignored). */
export function handleLiveEvent(event: LiveEvent): void {
  const room = useLiveRoom.getState();
  const id = room.streamId;
  if (!id) return;
  switch (event.type) {
    case 'live.comment':
      if (event.data.streamId !== id || room.comments.some((c) => c.id === event.data.id)) return;
      useLiveRoom.setState({ comments: [...room.comments, event.data].slice(-MAX_COMMENTS) });
      return;
    case 'live.comment.hidden':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({
        comments: room.comments.filter((c) => c.id !== event.data.commentId),
      });
      return;
    case 'live.stats':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({
        viewerCount: event.data.viewerCount,
        likeCount: Math.max(room.likeCount, event.data.likeCount),
      });
      return;
    case 'live.likes':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({
        likeCount: room.likeCount + event.data.count,
        heartTick: room.heartTick + Math.min(event.data.count, 8),
      });
      return;
    case 'live.guests':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({ guests: event.data.guests });
      return;
    case 'live.settings':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({ commentsEnabled: event.data.commentsEnabled });
      return;
    case 'live.ended':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({
        ended: { status: event.data.status, endReason: event.data.endReason },
      });
      return;
    case 'live.guestRequest':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({
        pendingRequests: [
          ...room.pendingRequests.filter((r) => r.id !== event.data.id),
          event.data,
        ],
      });
      return;
    case 'live.guestDecision':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({ guestDecision: event.data.status });
      return;
    case 'live.moderated':
      if (event.data.streamId !== id) return;
      useLiveRoom.setState({ moderation: event.data.action });
      return;
    case 'live.gift':
      if (event.data.streamId !== id) return;
      useGiftFeed.getState().pushBurst(event.data);
      return;
  }
}

/**
 * Collects heart taps and sends them in one request every `delayMs`, so a
 * burst of taps is a single API call (the server accepts up to 50 at once).
 */
export function createHeartBatcher(
  send: (count: number) => Promise<unknown>,
  delayMs = 1500,
): { tap: () => void; flush: () => void } {
  let pending = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const count = Math.min(pending, 50);
    pending = 0;
    if (count > 0) void send(count).catch(() => undefined);
  };
  return {
    tap: () => {
      pending += 1;
      if (pending >= 50) flush();
      else if (!timer) timer = setTimeout(flush, delayMs);
    },
    flush,
  };
}

/** 950, 1.2K, 3.4M. */
export function formatCount(n: number): string {
  if (n < 1000) return String(Math.max(0, Math.floor(n)));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}
