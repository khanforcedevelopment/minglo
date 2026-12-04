# Phase Completion Report — Phase 10: Premium memberships

Status: complete on 2026-12-04 under the owner's standing approval. Purchases stay off (`payments.subscriptions`) until the store products and RevenueCat keys exist.

## 1. Completed features

- **Four tiers**: Minglo Free, Plus, Gold and VIP, configurable through `limits.tiers` (defaults in `@minglo/config`).
  - Free: basic discovery, 50 likes a day, matching, messaging, social, ads allowed.
  - Plus: unlimited likes, rewind, more discovery filters, no ads.
  - Gold: everything in Plus, see who liked you, 5 Super Likes a day, 1 boost a month.
  - VIP: everything in Gold, 10 Super Likes, 4 boosts, priority discovery (ranking lift in Match), incognito mode (advanced privacy), profile customization (listed as coming soon, flag off), and exclusive configurable features (`membership.exclusiveFeatures`).
- **Billing periods**: monthly, quarterly and annual store products for both stores (18 default ids). Trials and introductory or promotional prices are configured in the stores and shown through the SDK. Server-side promo codes grant a tier for a number of days, with caps, windows and a new-members-only option.
- **RevenueCat integration** (Google Play Billing and Apple In-App Purchase through RevenueCat):
  - Verified webhook: Authorization secret plus an optional HMAC signature over the raw body, refused when no secret is set.
  - Idempotent: events are stored by id and applied once; older events never overwrite newer state.
  - Handles purchase, renewal, trial, cancellation, uncancellation, expiration, refunds (`CUSTOMER_SUPPORT` cancellation), refund reversal, billing issues with grace periods, pauses, extensions and transfers.
  - Restore and sync: after a purchase or "Restore purchases", the server reads the subscriber from RevenueCat's REST API. The app never tells the server what it owns.
- **Entitlements**: each store subscription keeps exactly one membership grant in step (tier, end time or revoked). Every tier check in the app reads those grants, so purchases, promo codes and admin grants behave the same.
- **Price sync**: the app shows only the store's localized prices; the server records the last USD price reported by production purchase events for finance.
- **Worker**: a billing sweep every 15 minutes closes subscriptions whose expiry webhook never arrived (after 6 hours) and turns off incognito for anyone whose membership no longer includes it.
- **Mobile**: the paywall now shows the current plan (renews or ends on a date, payment problem notice), plan cards with store prices and trial notes, monthly, 3-month and yearly choices, buy, restore, manage subscription (store page), the auto-renew notice, and promo codes. The privacy screen sends non-VIP members to the plans when they turn on incognito. 6 locales.

## 2. Incomplete / not done

- No RevenueCat project, App Store Connect or Google Play products exist yet, so no real purchase was made. Owner steps are in `OWNER_TODO.md`.
- The RevenueCat REST v1 subscriber fields were taken from RevenueCat's documentation and tested against a local stand-in, not the real service.
- VIP profile customization is not built (flag off, shown as coming soon).
- Tier changes are applied when the store reports the new period; `PRODUCT_CHANGE` events are logged only.
- Promo codes, products and failed billing events are managed with SQL until the admin dashboard (Phase 13).

## 3. Files

- Database: `database/migrations/20261204000013_memberships.sql`.
- Packages: membership types, `redeemPromoSchema`, `revenueCatWebhookSchema`, `api.billing` client, new tier limits and RevenueCat env settings.
- API: `apps/api/src/billing/` (RevenueCat adapter, service, controllers, module); priority discovery in `match.service.ts`; incognito check in `profile.service.ts`; raw bodies kept in `bootstrap.ts`.
- Worker: `apps/worker/src/billing.ts`, scheduler `billing-sweep`, `billing.membership_changed` handler.
- Mobile: `src/app/subscription.tsx`, `src/app/privacy.tsx`, `src/lib/billing.ts`, `src/lib/billingCatalog.ts`, `src/lib/membership.ts`, locales, `app.json` (Google Play billing permission).
- Tests: `apps/api/test/billing.integration.test.ts`, `apps/api/test/revenuecat.test.ts`, the worker maintenance test, validation tests, `apps/mobile/__tests__/billing.test.ts`, and the profiles test (VIP gate for incognito).

## 4. Migrations

`20261204000013_memberships` (applied locally and in every integration test database). RLS is on for all new tables.

## 5. New dependencies

- `react-native-purchases` 12.1.0 (mobile, installed with `EXPO_OFFLINE=1 npx expo install`). It needs a development build; Expo Go runs it in preview mode.

## 6. Commands

- Webhook URL for RevenueCat: `POST /v1/billing/webhooks/revenuecat`.
- Create a promo code: `INSERT INTO membership_offers (code, tier, days, max_redemptions) VALUES ('WELCOME-VIP', 'vip', 7, 500);` then `UPDATE feature_flags SET enabled = true WHERE key = 'payments.promoCodes';`
- Turn on purchases (after the store and RevenueCat setup): `UPDATE feature_flags SET enabled = true WHERE key = 'payments.subscriptions';`

## 7. Android testing

The Android Hermes bundle export succeeds with the RevenueCat SDK included. No device, Google Play test track or RevenueCat project is available here, so no real purchase was tried (owner to-do).

## 8. Test results (real runs, sandbox)

- Format, lint, typecheck, unit tests: all green (mobile 50, validation 27, api 12, realtime 11, worker 12, …).
- Integration: API 78 (9 new billing), worker 11 (1 new billing), database + Redis 10. All pass.
- Build 13/13, Android Hermes export OK, `pnpm audit --prod --audit-level high`: no high or critical (7 moderate, transitive).
