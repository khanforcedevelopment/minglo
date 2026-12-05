import { ApiClientError } from '@minglo/api-client';
import type { AuthResult } from '@minglo/types';
import { router } from 'expo-router';
import type { TFunction } from 'i18next';
import { useAuthFlow } from '@/stores/authFlow';
import { applyTokens } from '@/stores/session';

/** Moves the user to the next screen for any sign-in/sign-up result. */
export async function handleAuthResult(result: AuthResult): Promise<void> {
  const flow = useAuthFlow.getState();
  switch (result.status) {
    case 'authenticated':
      await applyTokens(result.tokens, result.user);
      flow.reset();
      router.replace('/(tabs)/match');
      return;
    case 'challenge_required':
      flow.setChallenge(result.challenge, result.reason);
      router.push('/(auth)/verify-otp');
      return;
    case 'mfa_required':
      flow.setMfaToken(result.mfaToken);
      router.push('/(auth)/mfa');
      return;
    case 'registration_required':
      flow.setDraft({
        method: 'social',
        socialToken: result.socialToken,
        email: result.email ?? undefined,
      });
      router.push('/(auth)/profile-setup');
      return;
  }
}

const CODE_TO_KEY: Record<string, string> = {
  INVALID_CREDENTIALS: 'authFlow.errors.invalidCredentials',
  INVALID_CODE: 'authFlow.errors.invalidCode',
  OTP_ATTEMPTS_EXCEEDED: 'authFlow.errors.locked',
  ACCOUNT_EXISTS: 'authFlow.errors.accountExists',
  ACCOUNT_EXISTS_LINK_REQUIRED: 'authFlow.errors.linkRequired',
  ACCOUNT_TEMPORARILY_LOCKED: 'authFlow.errors.locked',
  RATE_LIMITED: 'authFlow.errors.locked',
  OTP_RATE_LIMITED: 'authFlow.errors.locked',
  OTP_RESEND_TOO_SOON: 'authFlow.errors.locked',
  LOGIN_RATE_LIMITED: 'authFlow.errors.locked',
  TEMPORARILY_BLOCKED: 'authFlow.errors.locked',
  ACCOUNT_SUSPENDED: 'authFlow.errors.suspended',
  ACCOUNT_BANNED: 'authFlow.errors.banned',
  DEVICE_ACCOUNT_LIMIT: 'authFlow.errors.deviceLimit',
  DISPOSABLE_EMAIL: 'authFlow.errors.disposableEmail',
  REAUTH_REQUIRED: 'authFlow.errors.reauth',
  UNAUTHORIZED: 'authFlow.errors.sessionExpired',
  PROVIDER_NOT_CONFIGURED: 'authFlow.socialNotConfigured',
  INVALID_IMAGE: 'profileEdit.errors.invalidImage',
  PHOTO_LIMIT: 'profileEdit.errors.photoLimit',
  DUPLICATE_PHOTO: 'profileEdit.errors.duplicatePhoto',
  CONTACT_INFO_NOT_ALLOWED: 'profileEdit.errors.contactInfo',
  FEATURE_DISABLED: 'profileEdit.errors.featureDisabled',
  PHOTO_REQUIRED: 'profileEdit.errors.photoRequired',
  VERIFICATION_PENDING: 'profileEdit.errors.verificationPending',
  ALREADY_VERIFIED: 'profileEdit.errors.alreadyVerified',
  VIDEO_TOO_LONG: 'profileEdit.errors.videoTooLong',
  VIDEO_TOO_SHORT: 'profileEdit.errors.invalidVideo',
  INVALID_VIDEO: 'profileEdit.errors.invalidVideo',
  UPLOAD_TOO_LARGE: 'profileEdit.errors.tooLarge',
  UPLOAD_NOT_FOUND: 'profileEdit.errors.uploadFailed',
  UPLOAD_MISSING: 'profileEdit.errors.uploadFailed',
  UPLOAD_RATE_LIMITED: 'authFlow.errors.locked',
  CHALLENGE_EXPIRED: 'profileEdit.errors.challengeExpired',
  PROFILE_UNAVAILABLE: 'profileEdit.errors.unavailable',
  PREMIUM_REQUIRED: 'membership.required',
  PROMO_INVALID: 'membership.errors.PROMO_INVALID',
  PROMO_ALREADY_USED: 'membership.errors.PROMO_ALREADY_USED',
  PROMO_EXHAUSTED: 'membership.errors.PROMO_EXHAUSTED',
  PROMO_NOT_ELIGIBLE: 'membership.errors.PROMO_NOT_ELIGIBLE',
  BILLING_PROVIDER_ERROR: 'membership.errors.BILLING_PROVIDER_ERROR',
  INSUFFICIENT_COINS: 'coins.errors.INSUFFICIENT_COINS',
  WALLET_FROZEN: 'coins.errors.WALLET_FROZEN',
  COIN_SPEND_LIMIT: 'coins.errors.COIN_SPEND_LIMIT',
  GIFT_RATE_LIMITED: 'coins.errors.GIFT_RATE_LIMITED',
  IDEMPOTENCY_KEY_REUSED: 'coins.errors.IDEMPOTENCY_KEY_REUSED',
  BOOST_ACTIVE: 'coins.errors.BOOST_ACTIVE',
  GIFT_NOT_FOUND: 'coins.errors.GIFT_NOT_FOUND',
  RECIPIENT_UNAVAILABLE: 'coins.errors.RECIPIENT_UNAVAILABLE',
  REFERRAL_INVALID: 'invite.errors.REFERRAL_INVALID',
  REFERRAL_SELF: 'invite.errors.REFERRAL_SELF',
  REFERRAL_ALREADY_CLAIMED: 'invite.errors.REFERRAL_ALREADY_CLAIMED',
  REFERRAL_TOO_LATE: 'invite.errors.REFERRAL_TOO_LATE',
};

/** Translates API errors into user-facing text; field errors are returned separately. */
export function describeError(
  err: unknown,
  t: TFunction,
): { message: string; fields: Record<string, string> } {
  if (err instanceof ApiClientError) {
    if (err.isNetworkError) return { message: t('authFlow.errors.network'), fields: {} };
    const fields = (err.details?.fields as Record<string, string> | undefined) ?? {};
    const key = CODE_TO_KEY[err.code];
    return { message: key ? t(key) : err.message || t('authFlow.errors.generic'), fields };
  }
  return { message: t('authFlow.errors.generic'), fields: {} };
}
