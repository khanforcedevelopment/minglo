# Phase Completion Report — Phase 12: Advertising and user growth

Status: complete on 2026-12-05 under the owner's standing approval. Every ads and growth flag stays off until the owner sets up AdMob and an invite domain.

## 1. Completed features

- **AdMob**: `react-native-google-mobile-ads` with Google's UMP consent form before any ad request, personalised-ads choice saved on the server, and an "Ad privacy choices" entry in Settings. Dev builds use only Google's public test units.
- **Native ads** in the feed after every `nativeEvery` posts (default 8), clearly marked as ads.
- **Interstitials** only at natural breaks (after leaving a profile), after enough actions and minutes, capped per session (defaults 12 actions, 240 s, 3 per session). Never on calls, reports, safety, verification, payment, settings or sign-in screens.
- **Rewarded video** for one Super Like credit, paid only from AdMob's signed server-side callback, once per transaction, up to 5 a day.
- **Premium ad removal**: plans with no ads get `enabled: false`; rewarded video stays available as an opt-in.
- **Referrals**: one code per member, invite link, QR invite, code entry, `minglo://invite/<code>` and `/i/<code>` links saved until sign-up and then claimed. Rewards (50 and 20 points by default) are paid by the worker only after the new account qualifies.
- **Referral fraud protection**: new accounts only, one claim, no self or mutual invites, shared device rejected, inviter caps per day and month, qualification window with expiry, reasons kept for review.
- **Welcome reward** (25 points, once), **announcements and campaigns** (audience, language, country, time window, in-app links only, dismissible), **push notification preferences** per category with marketing opt-in, **onboarding analytics** (whitelisted events, anonymous install id, 180-day retention).
- Daily check-in rewards already existed from Phase 6.

## 2. Incomplete / not done

- No AdMob account, app ids or unit ids; no ad was shown on a device and no real SSV callback was received.
- Invite domain is a placeholder, so App Links and universal links are not set up.
- Announcements and referral reviews are managed with SQL until the admin dashboard (Phase 13). No campaign push sender.
- Same-network referral checks are not done (raw IPs are not stored).

## 3. Files

- Database: `database/migrations/20261205000015_growth.sql`.
- Packages: growth and ads types, validation schemas and analytics whitelist, `api.growth`, `api.notificationPreferences`, `api.analytics`, `api.ads`; env `ADMOB_SSV_KEYS_URL`.
- API: `apps/api/src/growth/` (growth and ads services, AdMob verifier, controllers, module).
- Worker: `apps/worker/src/growth.ts`, push categories in `messaging.ts`, scheduler `growth-referrals`.
- Mobile: `src/lib/{growthCore,growth,adsCore,ads}.ts`, `src/components/ads/NativeAdCard.tsx`, `src/components/growth/AnnouncementBanner.tsx`, `src/app/invite/`, `src/app/i/[code].tsx`, `src/app/notification-settings.tsx`, rewards, settings, feed, onboarding, locales, `app.json` plugin.
- Tests: `apps/api/test/growth.integration.test.ts`, worker maintenance test, `apps/mobile/__tests__/growth.test.ts`.

## 4. Migrations

`20261205000015_growth` (applied locally and in every integration test database). RLS on every new table.

## 5. New dependencies

`react-native-google-mobile-ads` 17.4.0, `react-native-svg` 15.16.0, `react-native-qrcode-svg` 6.3.54 (mobile).

## 6. Commands

- Turn on referrals and welcome reward: `UPDATE feature_flags SET enabled = true WHERE key IN ('growth.referrals', 'growth.welcomeReward');`
- Add an announcement: `INSERT INTO announcements (kind, title, body, action_path, action_label) VALUES ('feature', 'Voice notes', 'Send voice notes in chat', '/messages', 'Try it');` then turn on `growth.announcements`.
- Turn on ads after the AdMob setup: `ads.enabled`, then `ads.rewarded` and `ads.interstitial` as wanted.

## 7. Android testing

The Android Hermes bundle export succeeds. Ads need a development build (not Expo Go); none was run on a phone here.

## 8. Test results (real runs, sandbox)

See TESTING.md: format, lint, typecheck and unit tests green (mobile 61); API integration 97 (9 new growth), worker 13 (1 new).
