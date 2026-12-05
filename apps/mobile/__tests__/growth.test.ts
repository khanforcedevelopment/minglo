import { createEventQueue, inviteCodeFromText, normalizeInviteCode } from '../src/lib/growthCore';
import { isAdSlot, routeAllowsAds, shouldShowInterstitial, withAdSlots } from '../src/lib/adsCore';

describe('invite codes', () => {
  it('normalises typed codes and rejects junk', () => {
    expect(normalizeInviteCode(' abcd2345 ')).toBe('ABCD2345');
    expect(normalizeInviteCode('ab1')).toBeNull();
    expect(normalizeInviteCode('ABCDEF01')).toBeNull(); // 0 and 1 are not in the alphabet
    expect(normalizeInviteCode(undefined)).toBeNull();
  });

  it('finds the code in links, deep links and bare text', () => {
    expect(inviteCodeFromText('https://minglo.example/i/QWERTY23')).toBe('QWERTY23');
    expect(inviteCodeFromText('minglo://invite/qwerty23?x=1')).toBe('QWERTY23');
    expect(inviteCodeFromText('QWERTY23')).toBe('QWERTY23');
    expect(inviteCodeFromText('https://evil.example/other/path')).toBeNull();
  });
});

describe('analytics queue', () => {
  it('flushes at the batch size and keeps at most the cap', async () => {
    const sent: number[] = [];
    const q = createEventQueue(async (b) => void sent.push(b.length), 3, 5);
    q.add('app.opened');
    q.add('onboarding.started');
    expect(q.size()).toBe(2);
    q.add('onboarding.step_viewed', { step: 1 });
    await Promise.resolve();
    expect(sent).toEqual([3]);
    expect(q.size()).toBe(0);
  });

  it('survives a failed send', async () => {
    const q = createEventQueue(() => Promise.reject(new Error('offline')), 10);
    q.add('app.opened');
    await expect(q.flush()).resolves.toBeUndefined();
  });
});

describe('ad rules', () => {
  it('never allows ads on calls, reports, safety or payment screens', () => {
    for (const p of ['/call/1', '/settings', '/wallet', '/verify', '/live/abc', '/subscription']) {
      expect(routeAllowsAds(p)).toBe(false);
    }
    expect(routeAllowsAds('/feed')).toBe(true);
  });

  const rules = { available: true, minSeconds: 240, perSession: 3, afterActions: 12 };
  const base = { actions: 12, shownThisSession: 0, lastShownAt: null, sessionStartedAt: 0 };
  const ctx = { pathname: '/feed', guarded: false, now: 300_000 };

  it('shows an interstitial only at a natural break within the caps', () => {
    expect(shouldShowInterstitial(base, rules, ctx)).toBe(true);
    expect(shouldShowInterstitial({ ...base, actions: 5 }, rules, ctx)).toBe(false);
    expect(shouldShowInterstitial({ ...base, shownThisSession: 3 }, rules, ctx)).toBe(false);
    expect(shouldShowInterstitial({ ...base, lastShownAt: 200_000 }, rules, ctx)).toBe(false);
    expect(shouldShowInterstitial(base, rules, { ...ctx, guarded: true })).toBe(false);
    expect(shouldShowInterstitial(base, rules, { ...ctx, pathname: '/call/x' })).toBe(false);
    expect(shouldShowInterstitial(base, { ...rules, available: false }, ctx)).toBe(false);
  });

  it('inserts native ad slots between items only when enabled', () => {
    const items = Array.from({ length: 17 }, (_, i) => i);
    const merged = withAdSlots(items, 8, true);
    expect(merged.filter(isAdSlot)).toHaveLength(2);
    expect(merged[8]).toEqual({ ad: 0 });
    expect(withAdSlots(items, 8, false)).toBe(items);
    expect(withAdSlots(items.slice(0, 8), 8, true).filter(isAdSlot)).toHaveLength(0);
  });
});
