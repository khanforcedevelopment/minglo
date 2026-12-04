import type { Post, PostPage } from '@minglo/types';
import { type InfiniteData, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { TFunction } from 'i18next';
import { PostCard } from '@/components/social/PostCard';
import { api } from '@/lib/api';
import { SOCIAL_KEY, patchPost, timeAgo, tokenize } from '@/lib/social';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));

jest.mock('@/lib/api', () => ({
  api: { social: { react: jest.fn(), unreact: jest.fn(), save: jest.fn(), unsave: jest.fn() } },
  useAppConfig: () => ({ data: undefined }),
}));

const t = ((k: string, o?: Record<string, unknown>) =>
  o?.count !== undefined ? `${k}:${String(o.count)}` : k) as unknown as TFunction;

const post = (over: Partial<Post> = {}): Post => ({
  id: '0190a1b2-0000-7000-8000-0000000000p1',
  author: { userId: 'u1', displayName: 'Hina', verified: true, photoUrl: null },
  kind: 'text',
  body: 'Chai at sunset #karachi with @Sara',
  visibility: 'public',
  community: null,
  media: [],
  shared: null,
  hashtags: ['karachi'],
  mentions: [],
  counts: { reactions: 2, comments: 1, shares: 0 },
  myReaction: null,
  saved: false,
  mine: false,
  createdAt: new Date().toISOString(),
  editedAt: null,
  ...over,
});

// Infinite gcTime keeps React Query from leaving cache timers behind.
const client = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });

describe('social helpers', () => {
  it('splits hashtags and mentions but not number-only tags', () => {
    expect(tokenize('Hi #Lahore and @ali_1 #2024!')).toEqual([
      { kind: 'text', value: 'Hi ' },
      { kind: 'tag', value: '#Lahore' },
      { kind: 'text', value: ' and ' },
      { kind: 'mention', value: '@ali_1' },
      { kind: 'text', value: ' ' },
      { kind: 'text', value: '#2024' },
      { kind: 'text', value: '!' },
    ]);
    expect(tokenize('mail a@b.com')).toEqual([{ kind: 'text', value: 'mail a@b.com' }]);
  });

  it('formats short relative times', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    expect(timeAgo('2026-12-04T11:59:30Z', t, now)).toBe('social.time.now');
    expect(timeAgo('2026-12-04T11:55:00Z', t, now)).toBe('social.time.minutes:5');
    expect(timeAgo('2026-12-04T09:00:00Z', t, now)).toBe('social.time.hours:3');
    expect(timeAgo('2026-12-02T12:00:00Z', t, now)).toBe('social.time.days:2');
  });

  it('patches a post in every cached list and inside shares', () => {
    const qc = client();
    const original = post();
    const share = post({ id: 'share-1', kind: 'share', body: null, shared: original });
    qc.setQueryData<InfiniteData<PostPage>>([...SOCIAL_KEY, 'list', 'home'], {
      pages: [{ items: [original, share], nextCursor: null }],
      pageParams: [undefined],
    });
    patchPost(qc, original.id, (p) => ({ ...p, saved: true }));
    const items =
      qc.getQueryData<InfiniteData<PostPage>>([...SOCIAL_KEY, 'list', 'home'])?.pages[0]?.items ??
      [];
    expect(items[0]?.saved).toBe(true);
    expect(items[1]?.shared?.saved).toBe(true);
    patchPost(qc, original.id, () => null);
    const after =
      qc.getQueryData<InfiniteData<PostPage>>([...SOCIAL_KEY, 'list', 'home'])?.pages[0]?.items ??
      [];
    expect(after.map((p) => p.id)).toEqual(['share-1']);
    expect(after[0]?.shared).toBeNull();
  });
});

describe('PostCard', () => {
  it('shows the post and likes it optimistically', async () => {
    (api.social.react as jest.Mock).mockResolvedValue(undefined);
    const qc = client();
    const p = post();
    qc.setQueryData<InfiniteData<PostPage>>([...SOCIAL_KEY, 'list', 'home'], {
      pages: [{ items: [p], nextCursor: null }],
      pageParams: [undefined],
    });
    await render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <PostCard post={p} onReport={jest.fn()} />
        </ThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText('Hina')).toBeTruthy();
    expect(screen.getByText('#karachi')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('2'));
    await waitFor(() => expect(api.social.react).toHaveBeenCalledWith(p.id, 'like'));
    const cached = qc.getQueryData<InfiniteData<PostPage>>([...SOCIAL_KEY, 'list', 'home'])
      ?.pages[0]?.items[0];
    expect(cached?.myReaction).toBe('like');
    expect(cached?.counts.reactions).toBe(3);
  });

  it('marks posts under review for their author', async () => {
    await render(
      <QueryClientProvider client={client()}>
        <ThemeProvider>
          <PostCard post={post({ mine: true, moderationStatus: 'pending' })} />
        </ThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText('social.pendingReview')).toBeTruthy();
  });
});
