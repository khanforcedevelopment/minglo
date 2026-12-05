# Testing

## Commands

| Command                                                                                                                | What runs                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                                                                                                           | Prettier check, ESLint, TypeScript, unit tests (all workspaces)                                                                                               |
| `pnpm test`                                                                                                            | Unit tests via Turbo (vitest; Jest for mobile)                                                                                                                |
| `pnpm test:integration`                                                                                                | Real Postgres/PostGIS + Redis tests. Needs `pnpm docker:up` and env loaded (`set -a; . ./.env; set +a`). Skipped automatically when `DATABASE_URL` is absent. |
| `pnpm --filter @minglo/mobile test`                                                                                    | Jest (jest-expo) component, i18n and form tests                                                                                                               |
| `docker run --rm -i --network host -e BASE_URL=http://localhost:4000 grafana/k6 run - < tests/load/scenarios/smoke.js` | k6 smoke test (local)                                                                                                                                         |

## Suites

- **Packages** (vitest): ui (contrast/tokens), security (age, redaction, masking, location coarsening), config (env schemas, flags), validation (forms, 18+), api-client, observability, database (migration loading/checksums).
- **API** (vitest + Fastify inject, fake pool/Redis): health, readiness incl. DB-down 503 without secret leakage, version, app-config, request ids, error shape.
- **API auth integration** (`apps/api/test/auth.integration.test.ts`, `pnpm --filter @minglo/api test:integration`): the full app against a throwaway database and Redis DB 14. Codes are read by unsealing the outbox payload, exactly as the worker does.
- **Realtime**: auth handshake (valid, invalid, missing within deadline, revoked session), ping/pong, unknown event, oversized frame, connection cap.
- **Worker**: retry policy, final-failure detection, outbox relay batch, OTP delivery handler (sealed payload bound to challenge id), provider selection and HTTP error mapping; integration: account deletion and auth cleanup jobs.
- **Mobile** (Jest): i18n key parity + placeholder parity across 6 locales, UI component rendering, form schemas.
- **Integration**: see [DATABASE.md](DATABASE.md#verified-behaviour-integration-tests).
- **Load** (k6): `smoke.js` (local), `baseline-api.js` (staging only, requires `BASE_URL`), `realtime-connections.js` (50 sockets).

- **API match integration** (`apps/api/test/match.integration.test.ts`): flag gating, eligibility and two-way preference filtering, one match from two likes including a concurrent race, outbox event, unmatch, configurable daily limits, super-like card and who-liked-you by tier, cursor pagination without duplicates, advanced filters, rewind, boost, blocks and reports.

- **API discover integration** (`apps/api/test/discover.integration.test.ts`): flag gating, nearby distance order and privacy rules (hidden, blocked, incognito, no photo, friends-only mode), cache with fresh block checks, needs-location, pagination without duplicates, country/age/online/new filters, cursor tampering, shared-interest ranking, search, visitors (privacy, free vs paid), follows, favourites, friend requests (auto-accept, cool-down, policy), block cleanup, message requests (consent, contact-info filter, settings, configurable daily limit).

- **API social integration** (`apps/api/test/social.integration.test.ts`): flag gating; visibility for public, followers, friends, private and blocked; hybrid home feed (fan-out, read-time merge) and communities incl. not-a-member; reactions, comments and replies, hashtags, mentions, shares, saves, edit, delete, contact-info rejection; photo post pending until approved; trending and reporting threshold; rewards flags, check-in, points and opt-in rankings.

- **API messaging integration** (`apps/api/test/messaging.integration.test.ts`): flag gating and who may talk; one conversation per pair; outsiders get 404; concurrent retries with one `clientId` store one message; `before`/`after` sequence paging; realtime frames on Redis; unread counts, receipts and reciprocal read receipts; block (404, typing key removed, unblock does not restore contact); message request accept opens the chat; photo hidden until approved; replies, reactions, unsend; search, archive, mute, delete for me; duplicate-text spam limit and input validation; reports with evidence and `alsoBlock`; push token registration.
- **Worker messaging integration**: chat media approval, push skipped when online or muted, invalid push token removal, match push, partition maintenance, idempotency key cleanup.
- **Realtime**: per-user fan-out across devices through the event bus and unsubscribe on last close; typing relayed only between members.
- **Mobile**: message cache upsert and ordering, receipts and typing events, socket auth/backoff/resync, notification routing, message bubble states.

- **API calls integration** (`apps/api/test/calls.integration.test.ts`): flag and provider gating, region allow-list (profile and device country), only people who can message can call, ring → accept → token renew → end with duration and usage, AccessToken2 contents checked against the channel and uid, declined/cancelled/missed history and the missed filter, paging and hide, block ends a live call, report with block, per-pair limit.
- **Worker calls integration**: missed after the ring time with push, auto-end at the maximum length (capped duration and usage), spending alerts once per threshold.
- **Mobile**: call duration and signal helpers, missed-call rule, incoming call event opens the ringing screen once and never interrupts a live call, call notification routing.

- **API live integration** (`apps/api/test/live.integration.test.ts`): flag, region, verification and account-age gates; safety rules and contact details in titles; one stream per host; publisher vs subscriber tokens decoded (privileges, channel, uid, 10-minute viewer expiry); discovery tabs, country filter, following and paging; viewer count from heartbeats; comments, hearts and room events; comment hiding and comments off; guest requests, seat limit, guest tokens, removing a guest; mute, unmute and remove with moderation log; blocks hide streams and remove the viewer; report escalation once; capacity and budget stops.
- **Worker live integration**: silent and overlong streams ended, guest requests closed, usage metered, spending alerts once, moderator termination with log and outbox event.
- **API coins integration** (`apps/api/test/coins.integration.test.ts`, 10 tests): empty wallet, packages and catalog with purchases off; a verified purchase credited once (duplicate webhook and sync); sync crediting purchases the webhook missed; gifts once per idempotency key and only to reachable people (blocked, self, chat membership); live gifts to host or guest only; 20 concurrent spends never going below zero; boosts and Super Like credits used in Match; daily spend cap and gift rate limit with a fraud flag; refunds taking coins back, freezing the wallet and flagging it; ledger rows that cannot be updated or deleted and a balance that cannot go negative at the database level.
- **Worker coins integration**: ledger reconciliation flags a mismatch, gift-farming detection, and admin adjustments (role and reason checks, audit log).
- **Mobile coins** (`apps/mobile/__tests__/coins.test.ts`): gift artwork and burst sizes, live gifts queued only for the room on screen and capped, received-gift toast state.
- **API billing integration** (`apps/api/test/billing.integration.test.ts`): free tier and product list; webhooks refused without the secret, with a bad HMAC or a stale timestamp; purchase, duplicate delivery, cancel, out-of-order event, expiry; refund revokes at once; Google Play product ids, trials and billing grace; test events, unknown accounts and non-membership products ignored; transfers; restore through a stand-in RevenueCat REST API (request body ignored, no duplicates, sandbox switch); promo codes (flag, once per person, cap, new members only) unlocking VIP incognito; exclusive features per tier.
- **RevenueCat unit tests** (`apps/api/test/revenuecat.test.ts`): Authorization and HMAC checks, timestamp window, both checks together, subscriber parsing.
- **Worker billing integration**: missed expiries closed and grants revoked, incognito turned off without VIP, second run changes nothing.
- **Realtime**: live room membership check, room fan-out, kick drops the removed user, ended stream unsubscribes.
- **Mobile**: live room events (comments de-duplicated and capped, hearts, stats, guests, end, host decisions), heart batching, count formatting.

## Latest results (2026-12-05, Phase 13, sandbox container, real runs)

| Suite                                                                       | Result                                                                                                                                   |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| ui / security / database / api-client / observability / config / validation | 8 / 16 / 4 / 7 / 2 / 6 / 27 passed                                                                                                       |
| api / realtime / worker (unit)                                              | 12 / 11 / 12 passed (incl. RevenueCat webhook verification; worker integration tests skipped in unit run)                                |
| mobile (Jest)                                                               | 61 passed (incl. invite codes, analytics queue and ad rules)                                                                             |
| integration: database + Redis                                               | 10 passed                                                                                                                                |
| integration: API (real Postgres + Redis)                                    | 109 passed (13 auth, 7 profiles, 10 match, 7 discover, 7 social, 10 messaging, 7 calls, 8 live, 9 billing, 10 coins, 9 growth, 12 admin) |
| integration: worker                                                         | 13 passed (incl. calls, live, billing, coins and referral jobs)                                                                          |
| format + lint + typecheck + test                                            | all Turbo tasks green; Prettier clean                                                                                                    |
| builds                                                                      | 13/13; Android Hermes bundle export OK                                                                                                   |
| `pnpm audit --prod --audit-level high`                                      | no high/critical (9 moderate, transitive; the 3 new mobile packages add none)                                                            |

The profiles integration suite covers: editing and completion %, contact-info rejection, photo upload through a signed URL with crop and EXIF/GPS removal, visibility only after approval, tampered signed URLs, wrong type / oversized / non-image uploads, the 9-photo limit, reorder and delete, duplicate photos, privacy (pause, incognito, hidden distance, bucketed distance, hidden online status), share links and revoke, the verification badge (trigger refuses a badge without an approved request; selfie challenge, submission and decision), intro video duration and metadata stripping.

**Admin console:** one local Playwright run signed in with a password and a TOTP code, opened overview, users, a member, audit log and signed out.

**Not run:** real AdMob ads and a real SSV callback (no AdMob account), invite App Links / universal links (no domain), real calls and live streams (no Agora project, no device), real store purchases of memberships or coins (no RevenueCat project or store products), gift animations on a device, native Android/iOS builds, real push delivery (no EAS project or FCM/APNs keys), voice recording and video playback on a device, two phones chatting live, tests on a physical device (camera, picker, location), the S3 driver against a real bucket, real moderation or ID providers, end-to-end UI automation, staging load tests.
