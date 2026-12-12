# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/).

## [0.15.0] — 2026-12-12 — Phase 15: Internationalisation polish

### Added

- `apps/mobile/src/lib/format.ts`: times, dates, numbers and compact counts in the app language, always with Western digits.
- Store listing text in en, ar, ur, es, fr, pt (`apps/mobile/store/listing`), with a test for store field limits.
- Localized iOS app name and permission prompts (`apps/mobile/languages`, `expo.locales`).
- OTP email and SMS text in all 6 languages, picked from the member's locale (English fallback).
- RTL style test that refuses left/right margins and padding.

### Changed

- Swipe stamps stay on the physical side in RTL; badge labels and the swipe hint are translated.
- Chat times, boost end time, post dates, wallet, subscription, security and blocked dates use the shared formatter.

## [0.14.0] — 2026-12-05 — Phase 14: Analytics and experimentation

### Added

- A/B experiments (migration 17): `experiments` (variants with weights, traffic share, draft, running or stopped) and `experiment_exposures` (once per member); flag `analytics.experiments` (off); permission `experiments:manage` for Super Admin, Administrator and Marketing.
- Stable assignment from a hash of experiment and member, so no assignment is stored until the member sees the variant.
- API: `GET /v1/experiments`, `POST /v1/experiments/:key/exposure`; admin list, create, start and stop; admin analytics (onboarding funnel, daily sign-ups and last-seen, day-7 retention).
- Admin console: Experiments and Analytics pages. Mobile: `useExperiment(key)` hook.

## [0.13.0] — 2026-12-05 — Phase 13: Admin dashboard

### Added

- Admin sign-in (migration 16): argon2id passwords, mandatory TOTP enrolled on first sign-in, opaque server-side sessions (hashed tokens, 30-minute idle, 12-hour max), lockout after 5 failures, `admin.security` setting.
- Admin API under `/v1/admin` with `Authorization: Admin <token>` and one RBAC permission per route: dashboard counts, member search and details, suspend, ban and restore, report queue, photo, verification and post review, live streams and emergency stop, feature flags, finance overview with fraud flags and audited coin adjustments, announcements and referral results, admin accounts (create with a one-time password, disable, reset authenticator), own password change, audit log.
- Worker command `admin:create` for the first Super Admin.
- Admin console (Next.js): sign-in with password and authenticator code, role-filtered navigation, overview, users, moderation (live, photos, selfies, posts, reports), finance, marketing, configuration, audit log, admins, account.

### Changed

- The admin dev preview (`ADMIN_DEV_PREVIEW`) is removed; every console page now needs a verified admin session.

## [0.12.0] — 2026-12-05 — Phase 12: Advertising and user growth

### Added

- Growth tables (migration 15): referral codes and referrals with reject reasons, welcome rewards, announcements and campaigns with dismissals, notification preferences, onboarding analytics events, AdMob rewarded-ad log; flags `growth.referrals`, `growth.welcomeReward`, `growth.announcements`, `analytics.onboarding`, `ads.rewarded`, `ads.interstitial` (off).
- Growth API: invite code and link, referral claim with fraud checks, welcome reward, announcements, push preferences, onboarding analytics (whitelisted events), ads config, personalised-ads consent, AdMob server-side verification callback.
- Worker: hourly referral qualification (account age, verified contact, profile completion, shared device, inviter caps, expiry), analytics retention, pushes that respect notification preferences.
- Mobile: invite screen with QR code, share link and code entry; `minglo://invite/<code>` and `/i/<code>` links that claim after sign-up; push settings screen; Google UMP consent and ad privacy choices; native ads in the feed, interstitials only at natural breaks with caps, rewarded video for a Super Like; welcome reward; announcement banner; onboarding analytics; 6 locales.

### Changed

- `sendToUser` in the worker takes a push category so members can turn categories off.
- Calls, report panels and safety screens hold an ad guard so no ad can show over them.

## [0.11.0] — 2026-12-05 — Phase 11: Minglo Coins and virtual gifts

### Added

- Coins tables (migration 14): wallets with a non-negative balance, an append-only ledger with idempotency keys and the `apply_coin_delta` function, coin packages (100, 500, 1000, 5000, 10000), store purchases, gift catalog (Rose, Heart, Teddy Bear, Crown, Diamond, Luxury Car, Private Jet, Galaxy), append-only gift transactions, Super Like credits, audited admin adjustments and fraud flags; flags `coins.gifts`, `coins.customization`, `creator.earnings` (off).
- Coins API: wallet, packages, ledger history, sync from RevenueCat, boosts and Super Likes bought with coins; gifts API: catalog, send (chat, live, profile), history. Coin purchases and refunds handled from the RevenueCat webhook.
- Fraud controls: daily spend limits (lower for new accounts), gift rate limit, refund-after-spend freeze, hourly ledger reconciliation and gift-farming detection in the worker.
- Worker: `coins:adjust` command for finance staff, gift push notifications.
- Mobile: wallet with live balance, store prices, purchase, perks, coin activity and gift history; gift sheet in chat and live rooms; gift animations in live rooms; received-gift notice; 6 locales.

### Changed

- Match uses bought Super Like credits after the daily allowance; the quota reports `superLikeCredits`.
- The RevenueCat adapter also reads one-time purchases.

## [0.10.0] — 2026-12-04 — Phase 10: Premium memberships

### Added

- Membership tables (migration 13): store products per tier and period (monthly, quarterly, annual) for the App Store and Google Play, store subscriptions, an idempotent billing event log, server-side promo codes and redemptions; subscription and promo links on membership grants.
- Billing API: verified membership (`GET /v1/billing/membership`), product ids, restore/sync from RevenueCat's REST API, promo code redemption, and the RevenueCat webhook (Authorization header plus optional HMAC signature) handling purchases, renewals, trials, cancellations, expirations, refunds, billing grace periods, pauses and transfers, exactly once per event and in order.
- Minglo VIP perks: priority discovery in Match and incognito mode (advanced privacy); exclusive configurable features per tier (`membership.exclusiveFeatures`).
- Worker: billing sweep closes subscriptions whose expiry webhook never arrived and turns incognito off when a membership no longer includes it.
- Mobile: paywall with store prices from RevenueCat, period choice, purchase, restore, manage subscription, promo codes and current plan status; incognito sends non-VIP members to the plans; 6 locales.

### Changed

- Incognito mode now needs a tier with advanced privacy (Minglo VIP by default).
- The API keeps the raw JSON body for webhook signature checks.

## [0.9.0] — 2026-12-04 — Phase 9: Minglo Live

### Added

- Live tables (migration 12): streams, participants, guest requests, comments, moderation actions, daily provider usage, spending alerts; stream reports; optional live flags (off); live settings with an empty country allow-list.
- Live API: availability, go live (verified hosts, safety rules), discovery (trending, new, my country, following), join with publisher or short subscriber tokens, heartbeats and viewer counts, comments, hearts, follow host, guest requests and multi-guest seats, host moderation (hide comments, comments off, mute, remove, remove guest), reports with escalation, capacity and monthly budget stops.
- Realtime: live rooms (`live.join` / `live.leave`) with member checks and per-room fan-out across gateways.
- Worker: live sweep (silent hosts, maximum length, usage, spending alerts, comment retention) and the `live:terminate` emergency command for moderators.
- Mobile: Live tab with discovery, Go Live screen with safety rules, live room (host, guests, viewers) with comments, floating hearts, follow, ask to join, host tools, report; 6 locales.

### Changed

- The realtime socket also runs when only Live is enabled.
- Blocking takes the other person out of your live stream.
- RTC tokens can be issued for viewers (subscriber role, shorter expiry).

## [0.8.0] — 2026-12-04 — Phase 8: Audio and video calling

### Added

- Calls tables (migration 11): calls, daily provider usage, monthly spending alerts; call reports; calling settings with an empty country allow-list.
- Calls API: availability, start (ring), accept, end, token renewal, history with missed filter, hide, report; Agora AccessToken2 tokens signed on the server for a random channel and uid; one call at a time per person; per-day and per-pair limits; region allow-list on profile and device country.
- Worker: incoming-call push, missed calls after the ring time with a missed-call push, auto-end at the maximum length, provider usage and spending alerts.
- Mobile: call screen (ringing, incoming, in call) with mute, camera on/off, camera switch, speaker, signal bars, reconnecting state and duration; call history with missed filter, call back, report and remove; call buttons in chat; call notification routing; 6 locales.

### Changed

- Blocking someone ends any ringing or live call with them.
- The message report panel can also report a call.

## [0.7.0] — 2026-12-04 — Phase 7: Real-time private messaging

### Added

- Messaging tables (migration 10) with monthly message partitions and a partition maintenance function.
- Messaging API: conversations from matches, accepted requests and friendships; text, emoji, stickers, photos, short videos and voice notes; replies, reactions, unsend; delivery and read receipts; unread counts; search, archive, mute, delete for me; report with evidence and block; push token registration; idempotent sends and sequence-based sync.
- Realtime gateway: Redis-backed per-user event delivery across instances and typing indicators.
- Worker: push notifications via Expo (log provider by default), chat media approval, partition maintenance, idempotency key cleanup.
- Mobile: live inbox with search and archive, chat screen with stickers, emoji, photo, video and voice notes, long-press actions, ticks and typing, "Message" on member profiles, read receipts setting, push registration when an EAS project is configured; 6 locales.

### Changed

- Accepting a message request opens a conversation with the request text as the first message.
- Blocking now ends live typing and refreshes both inboxes.
- Database pools no longer crash the process when Postgres closes an idle connection.

## [0.6.0] — 2026-12-04 — Phase 6: Social networking and communities

### Added

- Social tables (migration 9): posts, media, reactions, comments, hashtags, mentions, saved posts, communities, feed fan-out tables, post reports, rewards.
- Social API: hybrid home feed, trending posts and hashtags, hashtag and community pages, posts with photos or a short video, visibility controls, reactions, comments with replies, shares, saves, reports; optional check-in, achievements and opt-in rankings behind flags.
- Worker: post fan-out, post media approval, feed trimming.
- Mobile Feed tab, composer, post detail with comments, communities, hashtag pages, saved posts and rewards screen.

### Changed

- Reports can point at a post.

## [0.5.0] — 2026-12-04 — Phase 5: Minglo Discover

### Added

- Discover tables (migration 8), API for sections, modes, filters, sorting, search, visitors, follows, favourites, friend requests, message requests and settings.
- Mobile Discover grid, filters, Connections and Discover settings screens; connect actions on member profiles.
- Discover retention in the worker cleanup job.

### Changed

- Incognito members are visible to people they liked, followed, befriended or sent a request to.
- Blocking also removes follows, favourites, friendships, visits and pending requests.
- Tier limits gain `dailyMessageRequests` and `canSeeAllVisitors`.

## [0.4.0] — 2026-12-04 — Phase 4: Minglo Match

### Added

- Swipes, mutual matches, unmatch, blocks, reports, boosts, membership grants, daily quotas and saved filters (migration 7).
- Match API with ranked PostGIS candidates and cursor pagination; safety API for blocks and reports.
- Mobile live swipe deck, match celebration, matches and liked-you screen, discovery filters, member profile with unmatch/block/report, blocked list.
- Worker job that cleans up old quota rows and boosts.

### Changed

- Public profile reads go through one batch visibility check that also hides blocked members; incognito members are visible to people they liked.

## [0.3.0] — 2026-12-03 — Phase 3: Complete user profile system (approved)

### Added

- Profile editing: pronouns, bio, job, education, height, city/country, relationship goal, languages, interests, hobbies, up to 3 prompts, discovery preferences, approximate location.
- Up to 9 photos with in-app cropping, server-side processing (EXIF/GPS removed), reordering and removal; optional 30-second intro video (behind `profile.introVideo`).
- Moderation queue for photos and videos; only approved media is shown to others.
- Privacy: hide from discovery, hide distance, hide online status, incognito, pause profile.
- Profile preview, completion percentage with next-step hints, online / last-active status.
- Share links (app-only) with revoke, and a landing `/open` page.
- Selfie verification with random pose and human review (behind `verification.selfie`); badge enforced by a database trigger. Identity verification visibly disabled.
- Object storage service (S3-compatible + local dev driver), storage deletion queue, upload expiry.

### Changed

- Account hard-delete now also deletes the user's media files.
- `sharp` 0.35.6 (security fixes in bundled libvips/libheif).

## [0.2.0] — 2026-12-03 — Phase 2: Authentication and account security (approved)

### Added

- Own authentication service: argon2id passwords, Ed25519 JWT access tokens, rotating refresh tokens with reuse detection, 90-day session limit, Redis-backed instant revocation.
- Email and phone registration with display name, date of birth (18+), gender, country, discovery preferences and recorded consent; OTP verification and resend.
- Google and Apple ID-token sign-in, account linking/unlinking, no automatic linking by email.
- Password recovery, password change, email/phone change with verification.
- Optional TOTP two-step verification with recovery codes.
- Device and session management; suspicious sign-in step-up codes; lockout; device account cap; disposable email block; risk-based CAPTCHA (server side).
- Account suspension/ban service and account deletion with a 30-day grace period and worker hard-delete.
- Worker OTP delivery (dev console, Resend and Twilio adapters) and maintenance jobs.
- Realtime first-frame authentication.
- Mobile auth flows, security screen and translations in 6 languages.
- `pnpm setup:dev-secrets` for local key generation; API and worker integration tests.

### Changed

- Realtime no longer accepts anonymous connections in development.
- `users` may have neither email nor phone (Apple accounts with hidden email).

## [0.1.0] — 2026-12-03 — Phase 1: Foundation (approved)

### Added

- pnpm + Turborepo monorepo, strict TypeScript, ESLint 9, Prettier, husky + lint-staged, GitHub Actions CI, Dependabot.
- Shared packages: types, config, validation, security, api-client, observability, database, ui (design tokens).
- NestJS/Fastify API with health, readiness, version, app-config endpoints, rate limiting, redaction, Swagger.
- WebSocket realtime gateway skeleton with presence, heartbeat, backpressure and drain.
- BullMQ worker with transactional outbox relay and dead-letter queue.
- PostgreSQL/PostGIS migrations (identity, admin RBAC, audit, outbox, flags, releases) with custom migrator; dev-only synthetic seed.
- Expo mobile app: animated splash, onboarding, auth screens (dev preview), 3-step profile setup, Match/Discover/Live/Messages/Profile tabs, settings, notifications, subscription and wallet previews; 6 languages incl. RTL Arabic/Urdu; light/dark themes.
- Private admin dashboard shell (dev-preview gated) and static landing site with download, legal drafts, delete-account and support pages.
- Integration tests (Postgres/PostGIS/Redis) and k6 load-test scenarios.
- Project documentation set.
