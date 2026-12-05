import type { NotificationPreferences } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useSession } from '@/stores/session';
import { api } from './api';
import { createEventQueue, normalizeInviteCode } from './growthCore';
import { useFlag } from './social';

export const GROWTH_KEY = ['growth'] as const;
export const PREFS_KEY = ['notification-preferences'] as const;

const PENDING_INVITE = 'minglo.pendingInvite';
const ANON_ID = 'minglo.analyticsId';

export function useReferral() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return useQuery({
    queryKey: [...GROWTH_KEY, 'referral'],
    queryFn: api.growth.referral,
    enabled: signedIn,
  });
}

export function useAnnouncements() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  const on = useFlag('growth.announcements');
  return useQuery({
    queryKey: [...GROWTH_KEY, 'announcements'],
    queryFn: api.growth.announcements,
    enabled: signedIn && on,
    staleTime: 10 * 60_000,
  });
}

export function useNotificationPreferences() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return useQuery<NotificationPreferences>({
    queryKey: PREFS_KEY,
    queryFn: api.notificationPreferences.get,
    enabled: signedIn,
  });
}

/** Keeps an invite code from a link until the person has an account. */
export async function savePendingInvite(code: string, source: 'link' | 'qr' | 'code') {
  const c = normalizeInviteCode(code);
  if (!c) return;
  await SecureStore.setItemAsync(PENDING_INVITE, JSON.stringify({ code: c, source })).catch(
    () => undefined,
  );
}

/**
 * After sign-in, uses a saved invite code once. The server decides whether it
 * counts; errors (old account, own code) just clear it.
 */
export async function claimPendingInvite(): Promise<boolean> {
  type Saved = { code: string; source: 'link' | 'qr' | 'code' };
  let saved: Saved | null = null;
  try {
    const raw = await SecureStore.getItemAsync(PENDING_INVITE);
    saved = raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    saved = null;
  }
  if (!saved) return false;
  try {
    await api.growth.claimReferral(saved.code, saved.source);
    return true;
  } catch {
    return false;
  } finally {
    await SecureStore.deleteItemAsync(PENDING_INVITE).catch(() => undefined);
  }
}

let anonId: string | null = null;
async function anonymousId(): Promise<string> {
  if (anonId) return anonId;
  try {
    anonId = await SecureStore.getItemAsync(ANON_ID);
  } catch {
    anonId = null;
  }
  if (!anonId) {
    anonId = Crypto.randomUUID();
    await SecureStore.setItemAsync(ANON_ID, anonId).catch(() => undefined);
  }
  return anonId;
}

const queue = createEventQueue(async (events) =>
  api.analytics.track({
    anonymousId: await anonymousId(),
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
    appVersion: Constants.expoConfig?.version ?? undefined,
    events,
  }),
);

/**
 * Onboarding funnel events. Only names the server whitelists, no personal
 * data; the server drops them while `analytics.onboarding` is off.
 */
export const analytics = {
  track: (name: string, properties?: Record<string, string | number | boolean>) =>
    queue.add(name, properties),
  flush: () => queue.flush(),
};

/** Uses a saved invite code once after sign-in (only while referrals are on). */
export function usePendingInviteClaim() {
  const qc = useQueryClient();
  const userId = useSession((s) => (s.status === 'signedIn' ? (s.user?.id ?? null) : null));
  const on = useFlag('growth.referrals');
  useEffect(() => {
    if (!userId || !on) return;
    void claimPendingInvite().then((claimed) => {
      if (claimed) {
        analytics.track('referral.claimed');
        void qc.invalidateQueries({ queryKey: [...GROWTH_KEY, 'referral'] });
      }
    });
  }, [userId, on, qc]);
}
