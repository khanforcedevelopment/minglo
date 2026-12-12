import type { Post, PostPage } from '@minglo/types';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import i18next, { type TFunction } from 'i18next';
import { useAppConfig } from './api';
import { useSession } from '@/stores/session';
import { formatDate } from './format';

export const SOCIAL_KEY = ['social'] as const;

/** True when a server feature flag is on for a signed-in member. */
export function useFlag(key: string): boolean {
  const config = useAppConfig();
  const signedIn = useSession((s) => s.status === 'signedIn');
  return signedIn && config.data?.features[key] === true;
}

/** The social feed needs a signed-in user and the `social.feed` flag. */
export function useSocialEnabled(): boolean {
  return useFlag('social.feed');
}

/**
 * Replaces a post everywhere it is cached (feeds, hashtag and community
 * pages, saved posts, the detail screen and shares that embed it).
 */
export function patchPost(qc: QueryClient, id: string, change: (p: Post) => Post | null): void {
  const apply = (p: Post): Post | null => {
    const next = p.id === id ? change(p) : p;
    if (next?.shared && next.shared.id === id) return { ...next, shared: change(next.shared) };
    return next;
  };
  qc.setQueriesData<InfiniteData<PostPage>>({ queryKey: [...SOCIAL_KEY, 'list'] }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map(apply).filter((p): p is Post => p !== null),
          })),
        }
      : data,
  );
  qc.setQueryData<Post>([...SOCIAL_KEY, 'post', id], (p) => (p ? (apply(p) ?? undefined) : p));
}

/** Short relative time: "now", "5m", "3h", "2d", or a date. */
export function timeAgo(iso: string, t: TFunction, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return t('social.time.now');
  if (seconds < 3600) return t('social.time.minutes', { count: Math.floor(seconds / 60) });
  if (seconds < 86_400) return t('social.time.hours', { count: Math.floor(seconds / 3600) });
  if (seconds < 7 * 86_400) return t('social.time.days', { count: Math.floor(seconds / 86_400) });
  return formatDate(iso, i18next.language || undefined, 'short');
}

/** Splits text into plain, #hashtag and @mention pieces for rendering. */
export function tokenize(text: string): { kind: 'text' | 'tag' | 'mention'; value: string }[] {
  const out: { kind: 'text' | 'tag' | 'mention'; value: string }[] = [];
  const re = /(^|[^\w#@])([#@])([A-Za-z0-9_]{1,50})/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index + (m[1]?.length ?? 0);
    if (start > last) out.push({ kind: 'text', value: text.slice(last, start) });
    const word = `${m[2]}${m[3]}`;
    const digitsOnly = /^\d+$/.test(m[3] ?? '');
    out.push({
      kind: m[2] === '#' ? (digitsOnly ? 'text' : 'tag') : 'mention',
      value: word,
    });
    last = start + word.length;
  }
  if (last < text.length) out.push({ kind: 'text', value: text.slice(last) });
  return out;
}
