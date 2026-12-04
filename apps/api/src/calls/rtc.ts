import { RtcRole, RtcTokenBuilder } from 'agora-token';
import type { ApiEnv } from '@minglo/config';

export interface RtcCredentials {
  appId: string;
  token: string;
  expiresAt: Date;
}

/**
 * A managed RTC provider. Audio and video go device-to-provider; Minglo only
 * signs short-lived tokens that let one uid join one channel.
 */
export interface RtcProvider {
  readonly name: string;
  readonly available: boolean;
  issue(channel: string, uid: number): RtcCredentials;
}

export const RTC_PROVIDER = Symbol('RTC_PROVIDER');

/** Calling stays unavailable until the owner configures a provider. */
export const noRtcProvider: RtcProvider = {
  name: 'none',
  available: false,
  issue() {
    throw new Error('No RTC provider is configured');
  },
};

/** Agora AccessToken2 for one channel and uid, publisher role, expiring after `ttlSeconds`. */
export function createAgoraProvider(
  appId: string,
  certificate: string,
  ttlSeconds: number,
  now: () => number = Date.now,
): RtcProvider {
  return {
    name: 'agora',
    available: true,
    issue(channel, uid) {
      const token = RtcTokenBuilder.buildTokenWithUid(
        appId,
        certificate,
        channel,
        uid,
        RtcRole.PUBLISHER,
        ttlSeconds,
        ttlSeconds,
      );
      return { appId, token, expiresAt: new Date(now() + ttlSeconds * 1000) };
    },
  };
}

export function createRtcProvider(env: ApiEnv): RtcProvider {
  if (env.RTC_PROVIDER === 'none') return noRtcProvider;
  if (!env.AGORA_APP_ID || !env.AGORA_APP_CERTIFICATE) {
    throw new Error('RTC_PROVIDER=agora needs AGORA_APP_ID and AGORA_APP_CERTIFICATE');
  }
  return createAgoraProvider(
    env.AGORA_APP_ID,
    env.AGORA_APP_CERTIFICATE,
    env.RTC_TOKEN_TTL_SECONDS,
  );
}
