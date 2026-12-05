# Phase Completion Report — Phase 11: Minglo Coins and virtual gifts

Status: complete on 2026-12-05 under the owner's standing approval. Coin purchases and gifts stay off (`payments.coins`, `coins.gifts`) until the store products and RevenueCat keys exist.

## 1. Completed features

- **Coin packages**: 100, 500, 1000, 5000 and 10000 coins as store consumables (`minglo_coins_<n>`), optional bonus coins per package, bought through RevenueCat. Prices come only from the store.
- **Wallet and ledger**: one wallet per member with a non-negative balance (database check), an append-only ledger with an idempotency key on every change and a reference to what it paid for, and one SQL function (`apply_coin_delta`) for every credit and debit, run inside the same transaction as the action.
- **Purchases**: credited once per store transaction from the verified RevenueCat webhook or from `/v1/coins/sync` (RevenueCat REST). The app never sends an amount.
- **Refund reconciliation**: refunds take the coins back up to the balance; any shortfall is recorded, the wallet is flagged and frozen after repeated refunds.
- **Spending**: gifts, 30-minute boosts and extra Super Likes (used in Match after the daily allowance). Profile customization and other premium features are configurable but off.
- **Gifts**: Rose, Heart, Teddy Bear, Crown, Diamond, Luxury Car, Private Jet, Galaxy, plus custom gifts added to `gift_catalog`. Sent in chat, in live rooms (to the host or a guest) and on profiles (API). Recipients get a realtime notice and a push; live rooms show an animation to everyone.
- **Fraud detection**: daily spend limits (lower for accounts under 7 days), a per-minute gift limit, refund-after-spend freezes, hourly ledger reconciliation (wallet vs. ledger) and gift-farming detection (5 or more new accounts gifting one person in a day). Flags land in `coin_fraud_flags`.
- **Admin adjustments**: `pnpm --filter @minglo/worker coins:adjust` for active super admins or finance staff, with a reason, written to `coin_admin_adjustments` and the admin audit log.
- **Not allowed**: transfers between members, cash-out and creator earnings (flag `creator.earnings` stays off).
- **Mobile**: wallet (balance, frozen notice, packages with store prices, buy, boosts and Super Likes, coin activity, gifts received and sent), gift sheet in chat and live rooms, live gift animations, received-gift notice, 6 locales.

## 2. Incomplete / not done

- No coin products exist in the stores or RevenueCat, so no real coin purchase was made. Owner steps are in `OWNER_TODO.md`.
- RevenueCat `non_subscriptions` fields were taken from its documentation and tested against a local stand-in.
- Profile screen has no gift button yet (the API supports profile gifts). Profile customization with coins is not built.
- Fraud flags, frozen wallets and the gift catalog are managed with SQL until the admin dashboard (Phase 13).
- Gift animations were not seen on a device.

## 3. Files

- Database: `database/migrations/20261204000014_coins.sql`.
- Packages: coin and gift types, `sendGiftSchema`, `coinSpendSchema`, history queries, `api.coins` and `api.gifts` clients.
- API: `apps/api/src/coins/` (service, controllers, module), coin events in `billing.service.ts`, one-time purchases in `billing/revenuecat.ts`, Super Like credits in `match.service.ts`.
- Worker: `apps/worker/src/coins.ts`, `apps/worker/src/adjust-coins.ts`, scheduler `coins-reconcile`, `gift.sent` push handler.
- Mobile: `src/app/wallet.tsx`, `src/components/gifts/`, `src/lib/coins.ts`, `src/lib/billing.ts`, `src/lib/live.ts`, `src/lib/messaging.ts`, chat and live screens, locales.
- Tests: `apps/api/test/coins.integration.test.ts`, the worker maintenance test, `apps/mobile/__tests__/coins.test.ts`.

## 4. Migrations

`20261204000014_coins` (applied locally and in every integration test database). RLS is on for all new tables. Append-only tables block updates and deletes except when a cascade from an account deletion removes them.

## 5. New dependencies

None.

## 6. Commands

- Turn on coins (after store and RevenueCat setup): `UPDATE feature_flags SET enabled = true WHERE key IN ('payments.coins', 'coins.gifts');`
- Adjust a balance: `pnpm --filter @minglo/worker coins:adjust <userId> <delta> --admin <adminUserId> --reason "why"`
- Add a custom gift: `INSERT INTO gift_catalog (id, name, coins, animation, tier, sort_order) VALUES ('rocket', 'Rocket', 1500, 'rocket', 'premium', 9);` (unknown animations get a generic gift look)

## 7. Android testing

The Android Hermes bundle export succeeds. No device, test track or RevenueCat project is available here, so no coin purchase or gift animation was tried on a phone.

## 8. Test results (real runs, sandbox)

- Format, lint, typecheck, unit tests: all green (mobile 54, validation 27, api 12, realtime 11, worker 12, …).
- Integration: API 88 (10 new coins), worker 12 (1 new coins), database + Redis 10. All pass.
- Build 13/13, Android Hermes export OK, `pnpm audit --prod --audit-level high`: no high or critical (9 moderate, transitive).
