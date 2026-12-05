import type { AdsConfig } from '@minglo/types';
import { useQuery } from '@tanstack/react-query';
import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import MobileAds, {
  AdEventType,
  AdsConsent,
  InterstitialAd,
  RewardedAd,
  RewardedAdEventType,
  TestIds,
} from 'react-native-google-mobile-ads';
import { create } from 'zustand';
import { useSession } from '@/stores/session';
import { api } from './api';
import { type InterstitialState, shouldShowInterstitial } from './adsCore';

export const ADS_KEY = ['ads', 'config'] as const;

type Slot = 'native' | 'interstitial' | 'rewarded';

/**
 * Ad unit ids from the app env. In development builds without ids, Google's
 * test units are used; other builds without ids show no ads.
 */
export function adUnit(slot: Slot): string | null {
  const env = process.env;
  const ids: Record<Slot, string | undefined> =
    Platform.OS === 'ios'
      ? {
          native: env.EXPO_PUBLIC_ADMOB_IOS_NATIVE,
          interstitial: env.EXPO_PUBLIC_ADMOB_IOS_INTERSTITIAL,
          rewarded: env.EXPO_PUBLIC_ADMOB_IOS_REWARDED,
        }
      : {
          native: env.EXPO_PUBLIC_ADMOB_ANDROID_NATIVE,
          interstitial: env.EXPO_PUBLIC_ADMOB_ANDROID_INTERSTITIAL,
          rewarded: env.EXPO_PUBLIC_ADMOB_ANDROID_REWARDED,
        };
  if (ids[slot]) return ids[slot]!;
  if (!__DEV__) return null;
  return slot === 'native'
    ? TestIds.NATIVE
    : slot === 'interstitial'
      ? TestIds.INTERSTITIAL
      : TestIds.REWARDED;
}

export function useAdsConfig() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return useQuery<AdsConfig>({
    queryKey: ADS_KEY,
    queryFn: api.ads.config,
    enabled: signedIn,
    staleTime: 5 * 60_000,
  });
}

interface AdState extends InterstitialState {
  /** Ads may be requested (consent gathered and SDK started). */
  ready: boolean;
  /** Screens or panels that must not be interrupted (calls, reports, safety). */
  guards: number;
  /** The route on screen, kept by `useTrackRoute` in the root layout. */
  pathname: string;
}

export const useAdState = create<AdState>()(() => ({
  ready: false,
  guards: 0,
  pathname: '/',
  actions: 0,
  shownThisSession: 0,
  lastShownAt: null,
  sessionStartedAt: Date.now(),
}));

/** Keeps interstitials away while this component is on screen. */
export function useNoAds(active = true) {
  useEffect(() => {
    if (!active) return;
    useAdState.setState((s) => ({ guards: s.guards + 1 }));
    return () => useAdState.setState((s) => ({ guards: Math.max(0, s.guards - 1) }));
  }, [active]);
}

let starting: Promise<boolean> | null = null;

/**
 * Asks for consent where the law needs it (Google's UMP form), records the
 * personalised-ads choice, then starts the SDK. Only runs when ads are on.
 */
export function startAds(): Promise<boolean> {
  starting ??= (async () => {
    try {
      const info = await AdsConsent.gatherConsent();
      if (!info.canRequestAds) return false;
      const choices = await AdsConsent.getUserChoices().catch(() => null);
      if (choices) void api.ads.consent(choices.selectPersonalisedAds).catch(() => undefined);
      await MobileAds().initialize();
      useAdState.setState({ ready: true });
      return true;
    } catch {
      starting = null;
      return false;
    }
  })();
  return starting;
}

/** Shows Google's privacy options form so people can change their ad choices. */
export async function openAdPrivacyOptions(): Promise<void> {
  await AdsConsent.showPrivacyOptionsForm();
  const choices = await AdsConsent.getUserChoices().catch(() => null);
  if (choices) await api.ads.consent(choices.selectPersonalisedAds).catch(() => undefined);
}

/** Starts the SDK for signed-in members whose plan shows ads. */
export function useAdsBootstrap() {
  const cfg = useAdsConfig().data;
  const wanted = Boolean(cfg && (cfg.enabled || cfg.rewarded.available));
  useEffect(() => {
    if (wanted) void startAds();
  }, [wanted]);
}

let preloaded: InterstitialAd | null = null;
let preloadedReady = false;

function preloadInterstitial() {
  const unit = adUnit('interstitial');
  if (!unit || preloaded) return;
  const ad = InterstitialAd.createForAdRequest(unit);
  preloaded = ad;
  preloadedReady = false;
  ad.addAdEventListener(AdEventType.LOADED, () => {
    preloadedReady = true;
  });
  ad.addAdEventListener(AdEventType.ERROR, () => {
    preloaded = null;
  });
  ad.addAdEventListener(AdEventType.CLOSED, () => {
    preloaded = null;
    preloadInterstitial();
  });
  ad.load();
}

/**
 * Counts a natural break (closing a profile, finishing a swipe batch) and
 * shows an interstitial only when every rule in `shouldShowInterstitial` holds.
 */
export function noteBreak(cfg: AdsConfig | undefined): void {
  const s = useAdState.getState();
  if (!cfg || !s.ready) return;
  useAdState.setState({ actions: s.actions + 1 });
  if (!cfg.interstitial.available) return;
  preloadInterstitial();
  const now = Date.now();
  const state = useAdState.getState();
  if (!preloaded || !preloadedReady) return;
  const ctx = { pathname: state.pathname, guarded: state.guards > 0, now };
  if (!shouldShowInterstitial(state, cfg.interstitial, ctx)) {
    return;
  }
  useAdState.setState({
    actions: 0,
    shownThisSession: state.shownThisSession + 1,
    lastShownAt: now,
  });
  void preloaded.show().catch(() => undefined);
}

/**
 * Plays a rewarded video. The reward is not given here: AdMob tells the
 * server (signed callback with this user id), and the server pays it.
 * Resolves true when AdMob reports the video was watched.
 */
export function playRewarded(userId: string): Promise<boolean> {
  const unit = adUnit('rewarded');
  if (!unit) return Promise.resolve(false);
  return new Promise((resolve) => {
    const ad = RewardedAd.createForAdRequest(unit, {
      serverSideVerificationOptions: { userId },
    });
    let earned = false;
    const offs = [
      ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
        void ad.show().catch(() => finish());
      }),
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      }),
      ad.addAdEventListener(AdEventType.CLOSED, () => finish()),
      ad.addAdEventListener(AdEventType.ERROR, () => finish()),
    ];
    function finish() {
      for (const off of offs) off();
      resolve(earned);
    }
    ad.load();
  });
}

/** Keeps the current route in the ad state so interstitials respect no-ad screens. */
export function useTrackRoute() {
  const pathname = usePathname();
  useEffect(() => {
    useAdState.setState({ pathname });
  }, [pathname]);
}
