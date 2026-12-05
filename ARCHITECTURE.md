# Architecture

## Overview

```
 Android / iOS app (Expo)        Admin (Next.js, private)      Landing (static export)
        │  HTTPS + WSS                    │ server-side fetch          │ (no API calls)
        ▼                                 ▼
 ┌──────────────┐   ┌──────────────────┐
 │  API (NestJS │   │ Realtime gateway │──── Redis (presence, pub/sub)
 │  + Fastify)  │   │ (Fastify + ws)   │
 └──────┬───────┘   └────────┬─────────┘
        │ SQL (pg pool)      │
        ▼                    ▼
   PostgreSQL 16 + PostGIS ◄──── Worker (BullMQ) ──── Redis (queues)
        ▲   outbox_events  ──────► relay ──► domain-events queue ──► DLQ
```

## Services

- **API** (`apps/api`): stateless REST. Fastify adapter, helmet, Redis-backed rate limiting, request ids, structured pino logging with redaction, global error filter producing `ApiErrorBody`, Swagger (non-prod only). Health: `/health` (liveness), `/ready` (DB + Redis, 503 while draining), `/v1/version`. Graceful shutdown marks readiness down, waits `SHUTDOWN_DRAIN_MS`, then closes.
- **Realtime** (`apps/realtime`): WebSocket gateway at `/ws`. Frame size cap 16 KB, backpressure disconnect at 1 MB buffered, heartbeat reaps dead sockets, per-instance connection cap (close 1013), restart drain (close 1012). Instance presence in Redis hash `realtime:instances`. Clients authenticate with the first frame (`auth` + access token, 10 s deadline); the gateway verifies the Ed25519 JWT with the public key only and checks Redis revocation markers on every heartbeat.
- **Worker** (`apps/worker`): BullMQ. Transactional outbox relay (`FOR UPDATE SKIP LOCKED`, deterministic job ids → idempotent), domain-event queue, dead-letter queue after final failure, schedulers via `upsertJobScheduler`, health server on 4200.

- **Object storage**: `StorageService` with two drivers. `s3` (any S3-compatible service: AWS S3, Cloudflare R2, Supabase Storage, MinIO) uses presigned URLs; `local` (development/test only) stores files on disk behind HMAC-signed API URLs. Uploads become photos/videos only after server-side processing; the worker drains `storage_deletions` and expires unused uploads.
- **Presence**: realtime writes `presence:user:{id}` (TTL ≈ 2.5 heartbeats); the API combines it with `last_active_at` (touched at most every 5 minutes) into a coarse activity status.

## Shared packages

`types` (wire contracts), `config` (brand, feature flags, tier limits, locales, zod env schemas), `validation` (zod schemas shared by app and API), `security` (age, redaction, masking, constant-time compare, location coarsening), `api-client` (typed fetch client with timeouts), `observability` (logger, request ids), `database` (pool, transactions, migrator), `ui` (design tokens + contrast checks).

## Mobile app

Expo SDK 58 / React Native 0.88 / React 19, expo-router (file-based), JS tabs with a custom floating tab bar, Reanimated 4 + Gesture Handler 3 for the swipe deck, TanStack Query for server state, zustand (persisted to SecureStore) for preferences, i18next with 6 locales (ar/ur RTL). Dev-only synthetic data lives in `src/dev/synthetic.ts` and is only rendered when `EXPO_PUBLIC_APP_ENV=development`.

## Minglo Match (Phase 4)

Candidate selection is one SQL statement. A bounded pool (1000 rows) is chosen through indexes: nearby people by PostGIS `ST_DWithin` on the GIST index (or the country filter when the viewer has no location), most recently active first. Hard filters run on the pool (both people's gender and age preferences, distance, status, privacy, approved photo, blocks, earlier swipes). The pool is then scored and keyset-paginated on `(score, id)` with a cursor carrying a snapshot time, so pages never repeat or skip.

Score: liked you 25 (super like 40), same relationship goal 15, shared interests 4 each (max 5), proximity up to 20, active today 15 / this week 8, profile completion /10, verified 5, active boost 30. Weights live in `apps/api/src/match/match.service.ts`.

Daily limits and premium features come from `defaultTierLimits` in `@minglo/config`, overridable per tier through the `limits.tiers` app setting (cached 60 s). A user's tier is their highest active `membership_grants` row.

## Minglo Discover (Phase 5)

Each Discover page is one SQL statement whose shape depends on the sort: recently active (keyset on `last_active_at, id`), newest (keyset on the time-ordered UUID v7 id), distance (PostGIS radius, keyset on whole kilometres and id) and recommended (bounded pool of 1000 most recently active, scored by shared interests, goal, proximity, activity, completion, verification and boosts, keyset on score with a snapshot time). Dating mode applies both people's gender and age preferences; friendship mode does not. The id list of each page is cached in Redis for `discover.cacheSeconds`; profiles are hydrated through `ProfileService.getManyPublic` on every request.

## Social feed (Phase 6)

The home feed is hybrid. When a post is created the API writes a `post.created` outbox event; the worker fans the post out into `feed_items` for every follower (one `INSERT ... SELECT`). Authors with more than `social.fanoutMaxFollowers` followers are recorded in `feed_pull_authors` instead, and their posts are merged in at read time together with your own posts and your communities. The feed query keysets on the time-ordered post id and applies one shared visibility predicate (`VISIBLE_POST` in `apps/api/src/social/sql.ts`: audience, blocks both ways, incognito, author active and not paused, moderation approved; authors always see their own posts). The worker removes `feed_items` for deleted posts and posts older than 60 days (older posts are still reachable on profiles, hashtags and communities).

Posts with media start as `pending`; each file goes through the same moderation event as profile media and the post becomes visible when every file is approved. Trending ranks the last 48 hours by `(reactions + 2·comments + 3·shares + 1) / (age_h + 2)^1.5`, caches the top 200 ids in Redis for 120 s and filters per viewer at read time. Rewards (check-in, achievements, rankings) are optional, behind their own flags, and award non-cash points through an append-only ledger.

## Private messaging (Phase 7)

Postgres is the only store of messages. `POST /v1/conversations/:id/messages` re-checks permission inside the transaction (`CAN_MESSAGE` in `apps/api/src/messaging/sql.ts`: both active, no block either way, active match or accepted request or friendship), takes the next `seq` under the conversation row lock (gap-free order per chat), stores the message and the idempotency key, updates both members' counters and writes a `message.created` outbox event, all in one transaction. After commit the API publishes small frames to Redis channels `rt:u:{userId}`. The realtime gateway (`apps/realtime`) subscribes only to the channels of users connected to that instance, so any number of gateways can run behind a load balancer; pub/sub is a notification path and losing a frame loses nothing. Clients resync with `?after=<seq>` after reconnecting, and the inbox and unread counts are always read from Postgres.

Typing indicators never touch Postgres: the API keeps the members of a conversation in a Redis set `rt:conv:{id}` and the gateway relays `typing` only between members. Blocking deletes that set and publishes `conversation.updated`, so typing stops at once and the next send fails the SQL check. The worker sends push notifications from the outbox (skipped when the recipient has a live socket, has muted the chat or is blocked; the text is never included), approves chat media through the moderation event, keeps four months of message partitions ahead, and removes idempotency keys after seven days.

## Audio and video calls (Phase 8)

Media flows through a managed RTC provider (Agora); Minglo servers only handle signalling and tokens. `POST /v1/calls` checks the flag, the provider, the messaging relationship, the region allow-list and the rate limits, then inside one transaction takes advisory locks on both user ids (sorted, so two people calling each other cannot deadlock), expires stale ringing calls, refuses if either person is already in a call, re-checks the relationship and inserts the call with a random channel name and random uids. It writes a `call.ringing` outbox event and publishes `call.incoming` to the callee over the same Redis per-user channels as messaging. The worker turns the outbox event into a push (sent even when a socket is open, since a backgrounded app may not show the ringing screen). Accepting returns a token for the callee; both apps join the channel with `react-native-agora`. Every state change is published as `call.updated` to both people.

A worker job every minute marks unanswered calls as missed (with a missed-call push), closes calls nobody hung up at `calls.maxMinutes` (counted as exactly the limit), and compares this month's participant-minutes with `calls.monthlyBudgetMinutes`, storing a `calls.spending_alert` once per threshold. Provider failures are handled as: no keys → calling is reported unavailable; token errors → `PROVIDER_NOT_CONFIGURED`; network loss in a call → the app shows "reconnecting" while Agora retries, and a call ended for `network` or `error` is counted as a failure in the daily usage.

## Minglo Live (Phase 9)

Live video never touches Minglo servers: the host (and up to `live.maxGuests` guests) publish to Agora in a live-broadcasting channel and viewers subscribe from Agora's edge network, which scales to large audiences without our API in the path. The API signs tokens (publisher for host and guests, 10-minute subscriber tokens for viewers so a removal takes effect quickly), stores stream state in Postgres and keeps the live audience in Redis: a sorted set of viewers by last heartbeat (`live:viewers:{id}`) and a member set the realtime gateway checks before letting a socket into the room (`rt:live:members:{id}`). Comments, hearts, guest changes and stats are published to `rt:live:{id}`; each gateway subscribes to that channel only while one of its sockets is in the room, so fan-out spreads across gateways. The host's heartbeat every 30 s updates the viewer count used for discovery ordering.

The worker sweep (every minute) ends streams whose host went silent for 90 s or that passed `live.maxMinutes`, adds a minute of usage per live stream (host and guests as broadcaster minutes, counted viewers as viewer minutes), raises spending alerts once per threshold per month, and deletes comments after 30 days. Going live is refused at `live.maxConcurrentStreams` and, with `live.stopAtBudget`, once the monthly budget is used. Reports escalate a stream to moderators, and the `live:terminate` command ends any stream immediately.

## Analytics and experiments (Phase 14)

Product analytics stay in Postgres for now: whitelisted onboarding events (Phase 12) and experiment exposures, read by aggregate queries for the admin Analytics page. Experiment variants come from a SHA-256 of the experiment key and member id, so assignment is stable across devices and needs no table; only exposures are written, once per member. Moving events to a warehouse (BigQuery, ClickHouse) is a later scale step.

## Admin dashboard (Phase 13)

The console (`apps/admin`, Next.js) never talks to the database. It keeps the admin's opaque session token in an httpOnly, SameSite=strict cookie and calls the API's `/v1/admin` routes from the server with `Authorization: Admin <token>`. The API checks the session (stage, idle time, expiry, account status) and the route's permission from `admin_role_permissions` on every request, so a disabled admin or a reset authenticator takes effect at once. Server actions do the writes; every write and every member-detail view lands in the append-only, monthly-partitioned `admin_audit_logs`. The first Super Admin comes from the `admin:create` worker command; there is no signup.

## Ads and growth (Phase 12)

Ads use Google AdMob through `react-native-google-mobile-ads`. The app asks for consent with Google's UMP form before any request and sends the personalised-ads choice to the API. Ad rules live in pure functions (`adsCore.ts`): native ads after every N feed posts, interstitials only at natural breaks (enough actions and minutes, per-session cap) and never on calls, reports, safety, verification, payment or settings screens, which also hold an ad guard. Paid plans with no ads get `enabled: false` from the server. Rewarded video pays only after Google's signed server-side callback, once per transaction. Referrals are claimed after sign-up from a saved invite link or QR code and paid by an hourly worker job once the new account qualifies. Onboarding analytics are batched in the app and sent with an anonymous install id; only whitelisted events are stored.

## Coins and gifts (Phase 11)

Minglo Coins are a closed in-app currency. `coin_wallets` holds the balance (a check constraint keeps it at zero or above) and `coin_ledger` holds every change, append-only, with a unique idempotency key per person. All credits and debits go through one SQL function, `apply_coin_delta`, which locks the wallet row, refuses to go below zero or to spend from a frozen wallet, and writes the ledger row in the same transaction as the purchase, gift or perk. Coin packages are store consumables bought through RevenueCat; the API credits them from the verified webhook or from `/v1/coins/sync` (RevenueCat REST), once per store transaction. Gifts debit the sender and record a `gift_transactions` row; recipients do not receive spendable coins, and creator earnings and withdrawals stay off (`creator.earnings`). The realtime gateway delivers `gift.received` to the recipient and `live.gift` to a live room, and the worker sends a push. An hourly worker job compares each wallet with the sum of its ledger and flags gift farming; finance staff adjust balances only through the audited `coins:adjust` command.

## Memberships (Phase 10)

Purchases go from the app to the App Store or Google Play through RevenueCat's SDK, with the Minglo user id as RevenueCat's app user id. RevenueCat validates the receipt and calls the API webhook; the API stores the event once, updates one `store_subscriptions` row per original transaction and keeps that subscription's single `membership_grants` row in step (tier and end time, or revoked). After a purchase or a restore the app calls `/v1/billing/sync`, and the API re-reads the subscriber from RevenueCat's REST API, so a membership shows at once even before the webhook lands. Every tier check in Match, Discover and privacy reads the active grants, so admin grants, promo codes and store purchases all work the same way. A worker sweep every 15 minutes closes subscriptions whose expiry webhook never came.

## Key decisions

- **Postgres as system of record, Redis as cache/queues only** (Redis `noeviction` so queues are never silently dropped).
- **Outbox pattern** for every side effect that must survive a crash (notifications, search indexing, analytics).
- **Feature flags default off** and are served to clients via `/v1/app-config` (cached 30 s).
- **RLS enabled on every table** with no policies: client roles get nothing by default; the API connects as a privileged role. This protects against accidental exposure if a Supabase anon key is ever used.
- **Stateless services** so each tier scales horizontally; see [SCALABILITY.md](SCALABILITY.md).
