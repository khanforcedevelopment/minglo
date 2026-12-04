import type { MatchCandidate } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import type { DeckCard } from '@/components/match/types';
import type { SyntheticProfile } from '@/dev/synthetic';
import { api, useAppConfig } from './api';
import { useSession } from '@/stores/session';

export const QUOTA_KEY = ['match', 'quota'] as const;
export const MATCHES_KEY = ['match', 'matches'] as const;

/** Real Minglo Match needs a signed-in user and the `match.enabled` flag. */
export function useMatchEnabled(): boolean {
  const config = useAppConfig();
  const signedIn = useSession((s) => s.status === 'signedIn');
  return signedIn && config.data?.features['match.enabled'] === true;
}

export function useMatchQuota(enabled = true) {
  return useQuery({ queryKey: QUOTA_KEY, queryFn: api.match.quota, enabled, staleTime: 30_000 });
}

export function useMatches(enabled = true) {
  return useQuery({
    queryKey: MATCHES_KEY,
    queryFn: () => api.match.matches(undefined, 50),
    enabled,
  });
}

export function useRefreshMatchData() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['match'] });
  };
}

const PALETTE: readonly (readonly [string, string, string])[] = [
  ['#3A1C71', '#D76D77', '#FFAF7B'],
  ['#0F2027', '#2C5364', '#43C6AC'],
  ['#41295A', '#2F0743', '#C33764'],
  ['#1D2B64', '#5B6FB5', '#F8CDDA'],
];

export function cardFromCandidate(c: MatchCandidate, t: TFunction): DeckCard {
  const p = c.profile;
  const where = [
    p.city ?? p.countryCode,
    p.distance ? t('profileView.distance', { label: p.distance.label }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const code = p.userId.charCodeAt(p.userId.length - 1);
  return {
    id: p.userId,
    name: p.displayName,
    age: p.age,
    subtitle: where,
    verified: p.verified,
    online: p.activity === 'online',
    bio: p.bio ?? '',
    tags: (c.sharedInterests.length > 0 ? c.sharedInterests : p.interests)
      .slice(0, 4)
      .map((i) => t(`interests.${i}`, { defaultValue: i })),
    photoUrl: p.photos[0]?.url ?? null,
    gradient: PALETTE[code % PALETTE.length]!,
    synthetic: false,
    superLikedYou: c.superLikedYou,
  };
}

export function cardFromSynthetic(p: SyntheticProfile, t: TFunction): DeckCard {
  return {
    id: p.id,
    name: p.name,
    age: p.age,
    subtitle: `${p.city} · ${t('match.kmAway', { km: p.distanceKm })}`,
    verified: p.verified,
    online: p.online,
    bio: p.bio,
    tags: p.interests,
    photoUrl: null,
    gradient: p.gradient,
    synthetic: true,
    superLikedYou: false,
  };
}
