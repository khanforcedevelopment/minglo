import type { Ionicons } from '@expo/vector-icons';
import type { CoinWallet, Gift, GiftTransaction, LiveGiftEvent } from '@minglo/types';
import { useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { create } from 'zustand';
import { useSession } from '@/stores/session';
import { api } from './api';

export const COINS_KEY = ['coins'] as const;
export const WALLET_KEY = [...COINS_KEY, 'wallet'] as const;
export const GIFT_CATALOG_KEY = ['gifts', 'catalog'] as const;

/**
 * The wallet as the server reports it. The app only shows the balance; every
 * change goes through the API, which keeps the ledger.
 */
export function useWallet() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return useQuery<CoinWallet>({
    queryKey: WALLET_KEY,
    queryFn: api.coins.wallet,
    enabled: signedIn,
    staleTime: 30_000,
  });
}

export function useGiftCatalog(enabled = true) {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return useQuery<Gift[]>({
    queryKey: GIFT_CATALOG_KEY,
    queryFn: api.gifts.catalog,
    enabled: signedIn && enabled,
    staleTime: 5 * 60_000,
  });
}

/** A fresh idempotency key for one spend; retries of the same action reuse it. */
export function newSpendKey(): string {
  return Crypto.randomUUID();
}

export interface GiftArt {
  icon: keyof typeof Ionicons.glyphMap;
  colors: readonly [string, string];
}

const ART: Record<string, GiftArt> = {
  rose: { icon: 'rose', colors: ['#FF4D6D', '#C9184A'] },
  heart: { icon: 'heart', colors: ['#FF758F', '#FF4D6D'] },
  teddy_bear: { icon: 'happy', colors: ['#C08552', '#8C5A3C'] },
  crown: { icon: 'ribbon', colors: ['#FFD166', '#F4A261'] },
  diamond: { icon: 'diamond', colors: ['#4CC9F0', '#4361EE'] },
  luxury_car: { icon: 'car-sport', colors: ['#EF233C', '#8D0801'] },
  private_jet: { icon: 'airplane', colors: ['#90E0EF', '#0077B6'] },
  galaxy: { icon: 'planet', colors: ['#C77DFF', '#3C096C'] },
};

/** Icon and colors for a gift's animation key; custom admin gifts get a generic look. */
export function giftArt(animation: string): GiftArt {
  return ART[animation] ?? { icon: 'gift', colors: ['#FF8FA3', '#C77DFF'] };
}

/** Bigger gifts get a longer and larger burst. */
export function burstSize(coins: number): 'small' | 'medium' | 'large' {
  if (coins >= 2000) return 'large';
  if (coins >= 200) return 'medium';
  return 'small';
}

interface GiftFeedState {
  /** The last gift received, shown briefly as a toast. */
  received: GiftTransaction | null;
  /** Gifts to animate in the live room on screen, oldest first. */
  bursts: { seq: number; gift: LiveGiftEvent }[];
  showReceived: (g: GiftTransaction | null) => void;
  pushBurst: (g: LiveGiftEvent) => void;
  shiftBurst: () => void;
  clearBursts: () => void;
}

/** At most this many gift animations wait in line; the rest are skipped. */
export const MAX_BURSTS = 6;

let burstSeq = 0;

export const useGiftFeed = create<GiftFeedState>()((set) => ({
  received: null,
  bursts: [],
  showReceived: (received) => set({ received }),
  pushBurst: (gift) =>
    set((s) => ({ bursts: [...s.bursts, { seq: (burstSeq += 1), gift }].slice(-MAX_BURSTS) })),
  shiftBurst: () => set((s) => ({ bursts: s.bursts.slice(1) })),
  clearBursts: () => set({ bursts: [] }),
}));
