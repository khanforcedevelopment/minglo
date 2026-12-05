# Progress

## Phase 15 — Internationalisation polish · status: in progress (paused 2026-12-05 at 9:50 PM Dubai, owner's stop time)

Branch `phase-15-i18n` (pushed, no PR yet).

### Done so far

- Translation audit: all 6 locales have the same 987 keys and matching placeholders (existing test). Strings identical to English are brand names or common loan words (Minglo Match, Live, Chat, Emoji, Online); nothing obviously untranslated.
- RTL audit: physical right offsets on the tab badge, call self-view, live guest column and badge, and the compose remove button changed to `end` / `paddingEnd`; new test `__tests__/rtl.test.ts` refuses left/right margins and padding. Back arrows and chevrons already flip with `I18nManager.isRTL`.

### Next (resume here)

1. Locale formatting: chat message times, the boost end time and older post dates now use the app language (others already did). Still to decide: Arabic-Indic digits for `ar` and `ur`, and compact live viewer counts (`1.2K`) per language.
2. RTL review of gesture-driven screens (swipe deck stamps, live hearts, audio progress bar) and a native-speaker review list for `ar`, `ur`, `es`, `fr`, `pt` in OWNER_TODO.
3. Locale content: store listing text per language, legal pages note, docs, full checks, PR, merge. Then Phase 16.

## Phase 14 — Analytics and experimentation · status: complete (2026-12-05, standing owner approval)

### Done

- Migration 17: experiments and exposures, `analytics.experiments` flag (off), `experiments:manage` permission.
- API: stable variant assignment, exposure logging, admin experiment controls, admin analytics (funnel, daily sign-ups, day-7 retention).
- Console: Experiments and Analytics pages. Mobile: `useExperiment` hook.
- Tests: 3 assignment unit tests, 3 integration tests.

### Next (resume here)

Phase 15 (internationalisation polish), in progress.

## Phase 13 — Admin dashboard · status: complete (2026-12-05, standing owner approval)

### Done

- Migration 16: admin passwords, sealed TOTP, lockout, `admin_sessions`, `admin.security` setting.
- API `/v1/admin`: sign-in with mandatory TOTP, RBAC guard, dashboard counts, members, suspend, ban and restore, reports, photo, selfie and post review, live list and emergency stop, feature flags, finance with fraud flags and coin adjustments, announcements and referral results, admin accounts, own password, audit log.
- Worker: `admin:create` for the first Super Admin.
- Console: sign-in, role-filtered navigation and all sections above; dev preview gate removed.
- Tests: 12 admin integration tests; one local Playwright run of the console.

### Session log

- 2026-12-05: Phase 13 implemented. Fixed during the session: a missing provider registration, report enum and response-shape mistakes in the new tests, a duplicated "(Dev)" label.

### Next (resume here)

Phase 14 (analytics and experimentation), done.

## Phase 12 — Advertising and user growth · status: complete (2026-12-05, standing owner approval)

### Done

- Migration 15: referral codes and referrals, welcome rewards, announcements and dismissals, notification preferences, onboarding analytics, AdMob rewarded-ad log; growth and ads flags (all off) and settings.
- API: invite code and link, referral claim with fraud checks, welcome reward, announcements, push preferences, onboarding analytics, ads config (ad-free plans), personalised-ads consent, AdMob SSV callback (ECDSA, once per transaction, daily cap).
- Worker: hourly referral qualification and payout, analytics retention, pushes that respect preferences.
- Mobile: invite screen (QR, share, code entry), invite deep links claimed after sign-up, push settings, UMP consent and ad privacy choices, feed native ads, interstitials at natural breaks with caps and an ad guard on calls, reports and safety screens, rewarded video, welcome reward, announcement banner, onboarding analytics; 6 locales.
- Tests: 9 API growth integration tests, 1 worker test, 7 mobile tests.

### Session log

- 2026-12-05: Phase 12 implemented, with a pause at the owner's request mid-phase. Fixed during the session: per-test IPs for the claim rate limit, a ref updated during render, an undefined variable in OTP verification, an orphaned French string from the locale script.

### Next

Phase 13 (admin dashboard), in progress.

## Phase 11 — Minglo Coins and virtual gifts · status: complete (2026-12-05, standing owner approval)

### Done

- Migration 14: wallets, append-only ledger (`apply_coin_delta`), packages, purchases, gift catalog and transactions, Super Like credits, admin adjustments, fraud flags; settings for prices and limits; `coins.gifts`, `coins.customization`, `creator.earnings` flags (off).
- API: wallet, packages, history, RevenueCat sync, coin purchases and refunds from the webhook, boosts and Super Likes for coins, gifts in chat, live and profiles with realtime events.
- Worker: hourly reconciliation and gift-farming flags, `coins:adjust` for finance staff with audit log, gift pushes.
- Mobile: wallet, gift sheet in chat and live, live gift animations, received-gift notice, 6 locales.
- Tests: 10 API coins integration tests, 1 worker test, 4 mobile tests; billing test updated.

### Session log

- 2026-12-05: Phase 11 implemented. Fixed during the session: balance checked before the daily limit, append-only triggers made to allow cascading account deletes, a test product id that became a coin product, a broken French string left by the locale script.

### Next

Phase 12 (ads and growth), done.

## Phase 10 — Premium memberships · status: complete (2026-12-04, standing owner approval)

### Done

- Migration 13: membership products (18 default store ids), store subscriptions, billing events, promo offers and redemptions; settings for sandbox purchases, extra grace hours and exclusive features; `payments.promoCodes` and `membership.profileCustomization` flags (off).
- API: membership status, products, sync/restore through the RevenueCat REST API, promo codes, and a verified, idempotent RevenueCat webhook (purchase, renewal, trial, cancel, uncancel, expiry, refund, refund reversal, billing issue with grace, pause, transfer). The app never reports its own purchases.
- Tier perks: priority discovery for VIP in Match ranking; incognito gated by advanced privacy; exclusive feature keys per tier.
- Worker: billing sweep (missed expiries, incognito clean-up).
- Mobile: paywall with store prices, periods, buy, restore, manage, promo codes and plan status; `react-native-purchases` 12; Google Play billing permission; 6 locales.
- Tests: 9 API billing integration tests, 5 webhook verification unit tests, 1 worker test, 2 validation tests, 3 mobile tests; the profiles test now checks the VIP gate for incognito.

### Session log

- 2026-12-04: Phase 10 implemented. Fixed during the session: error body paths in the new tests and a stray lint directive. Also repaired the missing 0.7.0 and 0.8.0 headings in CHANGELOG.md.

### Next

Phase 11 (Minglo Coins and virtual gifts), done.

## Phase 9 — Minglo Live · status: complete (2026-12-04, standing owner approval)

### Done

- Migration 12: live streams, participants, guest requests, comments, moderation log, usage, spending alerts, stream reports, live settings (country allow-list empty).
- API: availability, go live with eligibility and safety rules, discovery tabs and country filter, join and token renewal (publisher or subscriber), heartbeats and viewer counts, comments, hearts, follow host, guests (multi-guest seats), host moderation, reports with escalation, capacity and budget stops; blocks remove viewers.
- Realtime: live rooms with member checks and per-room fan-out.
- Worker: live sweep (silent and overlong streams, usage, spending alerts, comment cleanup) and the `live:terminate` emergency command.
- Mobile: Live tab, Go Live screen, live room with comments, floating hearts, guests, host tools and report; 6 locales.
- Tests: 8 API live integration tests, 1 worker test, 1 realtime test, 3 validation tests, 6 mobile tests.

### Session log

- 2026-12-04: Phase 9 implemented. Fixed during the session: the migration (edited before commit to point moderator columns at admin accounts, re-applied locally), report reasons in a test, leftover live streams between tests, a conditional hook call in the socket hook, and heart animation timers.

### Next

Phase 10 (premium memberships), done.

## Phase 8 — Audio and video calling · status: complete (2026-12-04, standing owner approval)

### Done

- Migration 11: calls, daily usage, spending alerts, call reports, calling settings (country allow-list empty by default).
- API: availability, ring, accept, end, token renewal, history with missed filter, hide, report with block; Agora tokens signed on the server; consent (only the callee accepts), one call at a time, per-day and per-pair limits, region gating on profile and device country; block ends live calls.
- Worker: incoming-call push, missed calls with push, auto-end at the maximum length, provider usage and spending alerts (every minute).
- Mobile: call screen with accept/decline, mute, camera, flip, speaker, signal bars, reconnecting and duration; call history; call buttons in chat and a Calls entry in Messages; notification routing; permissions; 6 locales.
- Tests: 7 API call integration tests, worker sweep test, 3 validation tests, 6 mobile call tests.

### Session log

- 2026-12-04: Phase 8 implemented. Fixed during the session: a migration I edited before it was committed (re-applied locally), an uncapped duration for auto-ended calls, a route rate limit that hid the call limit error, CJS typecheck of a test helper, and React lint errors from reading refs during render.

### Next

Phase 9 (live streaming) — done, see above.

## Phase 7 — Real-time private messaging · status: complete (2026-12-04, standing owner approval)

### Done

- Migration 10: conversations, members, monthly-partitioned messages, idempotency keys, reactions, messaging settings, push tokens, message reports, partition maintenance function.
- API: inbox with search and archive, open conversation, send (text, sticker, photo, video, voice; replies) with idempotency keys and gap-free sequence numbers, offline sync with `after`, receipts, reactions, unsend, mute, delete for me, report with evidence and block, read receipts setting, push tokens; permission and block checks on every operation; rate limits and duplicate-text spam check.
- Realtime gateway: Redis pub/sub per user across instances, typing relay between members only.
- Worker: Expo push (log provider by default), chat media approval, partition maintenance (also fixes the audit-log partition gap), idempotency key cleanup.
- Mobile: live Messages tab with unread badge, chat screen (stickers, emoji, photo, video, voice notes, reactions, replies, unsend, report, ticks, typing, mute, archive, delete, block), Message button on profiles, chat opens after accepting a request, read receipts setting, push registration; 6 locales.
- Tests: 10 messaging integration tests, worker push/partition test, realtime fan-out and typing tests, 9 mobile messaging tests.

### Session log

- 2026-12-04: Phase 7 implemented. Fixed during the session: a stale settings cache in a test, an unsend query that compared a rounded timestamp, push counting tokens outside the batch, and an unhandled error when Postgres closed an idle pool connection (would also have crashed the API on a database restart).

### Next

Phase 8 (voice and video calls) — done, see above.

## Phase 6 — Social networking and community · status: merged (PR #8, 2026-12-04)

### Done

- Migration 9: communities, posts, media, reactions, comments, hashtags, mentions, saved posts, feed fan-out tables, post reports, optional rewards tables.
- API: hybrid home feed, trending posts and hashtags, hashtag and community pages, posts (text, up to 10 photos or a 60 s video) with visibility controls, reactions, comments and replies, shares, saves, reports; optional check-in, achievements and opt-in rankings behind flags.
- Worker: fan-out on write with read-time merge for popular authors, post media approval, feed trimming.
- Mobile: Feed tab (Following, Trending, Communities), composer, post detail with comments, hashtag and community pages, saved posts, rewards screen; 6 locales.
- Tests: 7 social integration tests, 2 worker integration tests, validation and mobile tests.

### Session log

- 2026-12-04: Phase 6 implemented. Fixed during the session: a migration I edited before it was committed (local DB reset), worker test mocks, an unused import. Mobile tests needed a router mock and a React Query client without cache timers.

### Next

Phase 7 (real-time messaging).

## Phase 5 — Minglo Discover · status: merged (PR #7, 2026-12-04)

### Done

- Migration 8: discover settings, follows, private favourites, friend requests and friendships, profile visits, message requests, daily counters, `incognito_allows()`.
- API: Discover grid with six sections, dating/friendship modes, filters (country, city, distance, online, verified, age, languages, interests, goals), four sorts with keyset pagination, Redis-cached id pages; search; visitors; follow/favourite/friend/message-request actions; relationship state; Discover settings. Visits recorded on profile views. Blocks now clear every Discover connection.
- Worker: Discover retention (counters, old visits, answered requests) in the match cleanup job.
- Mobile: live Discover tab (search, modes, sections, infinite grid, pull to refresh, location prompt), filter sheet, Connections screen (visitors, requests, friends, following, followers, favourites), Discover settings, follow/favourite/friend/message-request actions on member profiles; 6 locales.
- Tests: 7 discover integration tests, worker retention test, validation, api-client and mobile tests.

### Session log

- 2026-12-04: Phase 5 implemented. One test failure was my own test setup (profile country not set by the location call); fixed in the test.

### Next

Phase 6 (social networking).

## Phase 4 — Minglo Match · status: merged (PR #6, 2026-12-04)

### Done

- Migration 7: swipes, matches (unique ordered pair), blocks, reports, boosts, membership grants, daily quotas, saved filters, discovery indexes, two settings.
- API: ranked candidates (PostGIS pool + scoring + keyset cursor), swipe with atomic mutual matching, super like, rewind, boost, quota, filters, matches list, unmatch, who liked you, block/unblock/list, report (+ optional block). Tier limits configurable via `limits.tiers`. Everything behind `match.enabled` except safety.
- Profiles: one shared visibility check for single and batch reads (blocks both ways, incognito visible only to people they liked).
- Worker: match cleanup job (old quota rows, ended boosts) every 6 h.
- Mobile: live swipe deck (optimistic, undo on error), Super Like, Rewind, Boost, quota badges, full profile view with unmatch/block/report, match celebration, matches + liked-you screen, discovery filters, blocked list; dev preview kept for when the flag is off; 6 locales.
- Tests: 10 match integration tests (incl. concurrent like race), worker cleanup test, mobile deck tests, validation tests.

### Session log

- 2026-12-04: Phase 4 implemented. Tests caught: the legacy free-likes setting overriding the new per-tier setting (order fixed in code); two wrong expectations in my own tests (distance bucket, a leftover user from an earlier test) fixed in the tests. Owner gave standing approval for all remaining phases; owner-only tasks go to the owner to-do list.

### Next

Phase 5.

## Phase 3 — Complete user profile system · status: approved and merged (2026-12-04)

### Done

- Migration 6: photos (max 9), intro video, prompt catalogue + answers, share links, verification requests, upload tracking, storage deletion queue, badge trigger, 3 new feature flags (off).
- API: profile read/edit with calculated age and completion %, preferences, privacy (discovery, hide distance, hide online status, incognito, pause), approximate location, prompts, preview, share links, public profile with visibility rules; signed uploads; photo processing (crop, rotate, resize, EXIF/GPS strip, duplicate check), reorder, delete; intro video (MP4/MOV ≤ 30 s, metadata stripped); selfie verification with random pose; identity verification disabled until a provider is chosen.
- Storage: S3-compatible driver + local development driver; worker drains deletions and expires unused uploads; account deletion now removes media files.
- Moderation: queue via outbox; manual by default; dev auto-approve in development only; verification never auto-approved.
- Presence: realtime marks users online in Redis; API shows coarse activity (online / today / this week) unless hidden.
- Mobile: edit profile (photo grid with add/reorder/remove and crop in the picker, intro video when enabled, all fields, interests, hobbies, languages, prompts, location, preferences), profile preview, privacy & visibility (incl. pause, incognito, share and revoke link), selfie verification (flag-gated), shared-profile deep link `minglo://u/<code>`, real profile tab with completion and next step; 6 locales.
- Landing: `/open` page for share links (no profile data, noindex).
- Tests: 7 new API integration tests (20 total), profile UI tests, validation/security/worker/realtime additions.

### Session log

- 2026-12-03: Phase 3 implemented. Tests caught: signed upload URLs exceeding Fastify's default 100-char param limit (raised to 1024); a wrong completion expectation in my own test (fixed the test, not the code). `pnpm audit` flagged high-severity libvips/libheif issues in sharp 0.34 — upgraded to sharp 0.35.6 and re-ran the API tests. MinIO could not be pulled in the sandbox, so the S3 driver is not tested live.

### Next

Phase 4.

## Phase 2 — Authentication and account security · status: approved and merged (2026-12-03)

### Done

- Migration 5: credentials, social identities, devices, sessions, rotating refresh tokens, OTP challenges, TOTP MFA + recovery codes, append-only auth events, suspensions, deletion request tracking.
- API `/v1/auth/*` and `/v1/me/*`: email and phone registration with full profile, preferences and consent; OTP verification; email/password and phone OTP login; Google and Apple token sign-in; password recovery; refresh rotation with reuse detection; device/session management; suspicious sign-in step-up; optional TOTP MFA; email/phone change with verification; account suspension (service); account deletion with 30-day grace.
- Abuse controls: per-route Redis rate limits, lockout, device account cap, disposable email block, normalised email uniqueness, risk-based CAPTCHA (Turnstile/hCaptcha ready).
- Worker: OTP delivery (dev console provider; Resend/Twilio adapters off), deletion and cleanup schedulers.
- Realtime: first-frame token auth, expiry and revocation enforcement.
- Mobile: real sign-up, sign-in, OTP, MFA, forgot/reset password, security screen (sessions, MFA, delete account), session restore with single-flight refresh, Apple button on iOS; 6 locales updated.
- Tests: 13 API auth integration tests, worker delivery + deletion tests, api-client refresh, validation, realtime auth.

### Session log

- 2026-12-03: Phase 2 implemented. Tests found a real bug: hard-deleting a user violated the `deletion_requests_identity` check (request row lost its `user_id`); fixed in migration 5 before it was ever applied outside the sandbox. Also fixed OTP attempts being double-counted, and the worker reading the outbox payload without unwrapping the relay envelope.

### Next

Phase 3 starts only after owner approval.

## Phase 1 — Foundation · status: approved (2026-12-03)

### Done

- Monorepo (pnpm, Turbo, TS strict, ESLint, Prettier, husky, CI, Dependabot).
- 8 shared packages with tests.
- API (health/ready/version/app-config, rate limit, redaction, Swagger, graceful drain).
- Realtime gateway skeleton; BullMQ worker with outbox relay + DLQ.
- 4 SQL migrations, migrator, dev synthetic seed; integration tests.
- Mobile app: splash, onboarding, auth + profile setup (dev preview), 5 tabs, settings, notifications, subscription & wallet previews, 6 languages incl. RTL, light/dark.
- Admin shell (dev-preview gated) and static landing site.
- k6 scenarios; local smoke + realtime runs.
- Docs set incl. SCALABILITY (1M-user plan) and COST_ESTIMATION.

### Session log

- 2026-12-03: Phase 1 implemented. Full check run found a validation bug (date-of-birth refine threw on malformed input; password-mismatch message hidden when terms unchecked) — fixed and covered by existing tests. OpenAPI generator now exits cleanly.

Approved by the owner on 2026-12-03.
