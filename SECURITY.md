# Security

## Secrets

- `.env` and all key material (keystores, `google-services.json`, `GoogleService-Info.plist`, `*.tfstate`) are gitignored. `.env.example` contains only local dev defaults and **empty** provider keys.
- Env is validated at boot with zod; validation errors list variable names only, never values.
- Production secrets will live in the hosting provider's secret manager / EAS secrets (Phase 18). No production credentials exist yet.

## Implemented controls (Phase 1)

- **Age**: 18+ enforced in shared validation, in the API layer (`isAdult`) and by a DB trigger on `users` (defence in depth).
- **Logging**: pino redaction of passwords, tokens, OTP codes, auth headers, cookies, emails/phones in known paths. DB/Redis connection strings are scrubbed from readiness errors.
- **HTTP**: helmet headers, CORS allow-list from env, 1 MB body limit, 30 s connection timeout, Redis-backed rate limiting, sanitized request ids, uniform error bodies (no stack traces).
- **Realtime**: every socket must authenticate with an access token within 10 s (4401 otherwise, in every environment), frame cap 16 KB, backpressure disconnect, connection cap.
- **Database**: RLS enabled everywhere (deny by default), append-only audit and consent tables, partitioned audit log, synthetic-data flag, seed refuses outside dev/test.
- **Location privacy**: helpers to coarsen coordinates and bucket distances so exact location never leaves the server.
- **Admin**: no public signup; accounts come from `admin:create` or a Super Admin. Sign-in needs an argon2id password and a TOTP code (mandatory, enrolled on first sign-in), sessions are opaque httpOnly cookies checked with the API on every page (30-minute idle, 12-hour max), 5 failed attempts lock the account for 15 minutes, and every route checks one RBAC permission. Security headers + `noindex`.
- **Mobile**: refresh token and installation id in SecureStore; access token in memory only. Unimplemented actions are disabled rather than faked.
- **Supply chain**: lockfile committed, `pnpm audit` in CI, Dependabot, restricted `onlyBuiltDependencies`.

## Authentication and account security (Phase 2)

- **Passwords**: argon2id (19 MiB, t=2, p=1). Unknown accounts still run a dummy verify so timing does not reveal whether an email exists. Minimum 10 characters with a letter and a digit.
- **Tokens**: Ed25519 JWT access tokens (15 min, `iss`/`aud` checked, `sid` claim). Opaque refresh tokens are stored as SHA-256 hashes and rotate on every use; presenting a used token revokes the whole session (theft detection). Sessions have a 90-day absolute limit.
- **Revocation**: logout, password change/reset, suspension, MFA changes and deletion revoke sessions in Postgres and push a short-lived marker to Redis, so access tokens stop working immediately on the API and realtime gateway. If Redis is down the check fails open (logged) and tokens still expire within 15 minutes.
- **OTP**: 6-digit codes, HMAC-hashed with a server pepper, 10-minute expiry, 5 attempts, 60 s resend cooldown, max 5 sends, per-destination (5/h) and per-IP (30/h) send limits. Codes travel to the worker only inside AES-256-GCM sealed outbox payloads bound to the challenge id. Phone login and password reset answer identically for unknown accounts (no enumeration).
- **MFA**: optional TOTP (RFC 6238) with replay protection (a time step can be used once) and 10 single-use recovery codes (HMAC-stored). TOTP secrets are sealed with AES-256-GCM at rest. MFA tokens are single-use and expire in 5 minutes.
- **Suspicious sign-in**: a new device combined with a new country (from a trusted edge header) or recent failed attempts triggers an emailed/SMS step-up code and a `auth.suspicious_login` event.
- **Brute force**: account lockout after 10 failures in 15 minutes, per-IP login limit, Redis-backed per-route rate limits.
- **Registration abuse**: max 2 accounts per app installation in 30 days, disposable-email blocklist, normalised-email uniqueness (Gmail dots/`+tags`), per-IP velocity risk score with CAPTCHA (Cloudflare Turnstile or hCaptcha) when configured. Without a CAPTCHA provider, high-risk sign-ups are refused.
- **Age**: 18+ checked in validation, API and a DB trigger; the explicit 18+ confirmation is stored as a consent record with terms and privacy acceptance (document version recorded).
- **Social sign-in**: Google and Apple tokens verified against the providers' JWKS (issuer, audience, expiry; Apple nonce). An existing email account is never linked automatically; the person signs in and links from settings.
- **Accounts**: suspensions/bans block sign-in and revoke sessions (expired suspensions lift automatically). Deletion has a 30-day grace period, then a worker job hard-deletes the user (cascade) and keeps an anonymised completion record.
- **Logging**: identifiers, IPs and install ids are stored only as HMACs in `auth_events`; the log is append-only.
- **Secrets**: `pnpm setup:dev-secrets` generates local keys into `.env` (gitignored). Production keys must come from a secret manager.

## Profiles and media (Phase 3)

- **Uploads** go to private storage through short-lived signed URLs bound to the user, kind, content type and size. Nothing is public; every read is a signed URL that expires (`MEDIA_URL_TTL_SECONDS`).
- **Photos** are decoded and re-encoded with sharp (auto-rotate, resize, JPEG). This strips EXIF, including GPS. Undecodable or oversized files are rejected and deleted. Duplicates are detected by content hash.
- **Videos** are parsed as MP4/MOV; duration is checked and metadata boxes (`udta`, `meta`, `uuid`) are neutralised so recorded location does not leak. Not transcoded yet.
- **Moderation**: every photo and video starts `pending`; other members only see `approved` items. `dev_auto_approve` works only in development/test. Production stays pending until human review (admin UI in Phase 13).
- **Verification badge** can only be set by `VerificationService.decide()` and is enforced by a database trigger. Selfies are private evidence, never shown on the profile, deleted 30 days after a decision.
- **Location**: exact coordinates stay in `user_locations` and are never returned; the app coarsens to ~1 km before sending; distance is bucketed and can be hidden.
- **Contact info filter**: bio, prompts, job, education, name and pronouns reject emails, phone numbers and messenger handles.
- **Share links** are random, revocable codes that open the app; the landing `/open` page shows no profile data and is `noindex`.
- **Deletion**: account deletion and photo/video removal queue storage keys in `storage_deletions` inside the same transaction; the worker deletes the files.

## Matching and member safety (Phase 4)

- **No fake activity**: matches are created only inside the transaction of a real second like, under a per-pair advisory lock and a unique pair key. Nothing seeds likes or matches.
- **Eligibility**: candidates and profiles exclude banned, suspended, deleted, scheduled-for-deletion, paused, hidden and under-18 accounts (18+ is also a database trigger). Incognito members appear only to people they liked.
- **Blocks** hide both people from each other everywhere (candidates, profiles, likes, matches) and end any match. Blocking and reporting work even when matching is switched off.
- **Reports** are stored for moderators with the reporter kept private; 20 per day per user; an outbox event lets moderation tooling react. Review UI arrives in Phase 13.
- **Quotas and entitlements** are enforced server-side in the swipe transaction; the app only displays them.
- **Location** stays bucketed; candidate ranking uses exact distance only inside the database.

## Discover (Phase 5)

- **Consent before contact**: someone you have not matched with can send one short message request (no contact details); nothing else reaches you unless you accept. You choose who may send requests (everyone, verified members, no one). Declined requests cannot be repeated for 30 days. Daily limits per plan.
- **Privacy**: Discover lists apply the same rules as Match (active, not paused, shown in discovery, approved photo, no blocks, not scheduled for deletion). Incognito members are visible only to people they reached out to. Favourites are private. Visits are recorded only for members who share visits; hiding your visits also hides your visitors. Distance sorting uses whole-kilometre buckets so the order reveals no more than the profile does.
- **Blocks** remove follows, favourites, friendships, visits and pending requests between the two people.
- **Caching** stores only id lists for 60 seconds; profiles are re-checked on every request, so a new block or privacy change applies immediately.

## Social (Phase 6)

- **Audience controls** on every post (everyone, followers, friends, only me), enforced by one SQL predicate used by every list and single read; blocked members never see each other's posts or comments. Shares can only point at public posts by someone else.
- **Moderation**: photos and videos are re-encoded/stripped like profile media and stay invisible to others until approved. Text with contact details is rejected. Reports are one per person per post; enough distinct reports send a post back to review. Hourly post limits and per-minute comment and reaction limits.
- **No automated or fake accounts**: there are no bot posters or seeded social content; synthetic data stays dev-only.
- **Rewards** are collectible points with no cash value. Popularity rankings are opt-in and off by default.

## Messaging (Phase 7)

- **Permission on every operation**: membership is checked for every read and write; sending re-checks the relationship and blocks inside the transaction, so a block takes effect immediately even for a request already in flight. Blocked pairs cannot see the conversation at all.
- **No message content in logs or pushes**: the API logs only event types and error messages; push notifications say "sent you a photo" and carry only ids. Report evidence (the reported message text) is stored only on the report row for the safety team.
- **Media** goes through the same stripping as profile media, and the recipient cannot load it until it is approved.
- **Anti-spam**: per-minute and per-day send limits and a duplicate-text check across chats, all configurable in `app_settings`; message requests keep their consent and contact-info rules from Phase 5.
- **Privacy**: read receipts are reciprocal and can be turned off; online status follows the Phase 3 privacy setting.

## Calls (Phase 8)

- **Never recorded**: no local or cloud recording is started anywhere; the call screen says so.
- **Consent**: only the callee can accept, a call rings for at most `calls.ringSeconds`, and only people who can already message each other can call. Blocking ends any live call at once.
- **Tokens on the server**: the Agora app certificate stays in the API environment; clients get a short-lived token for one random channel and their own random uid, so a token cannot join any other call. Call views never include tokens or channel names except in the join response for that participant.
- **Region gating**: calling is limited to `calls.allowedCountries`, empty by default (off everywhere until the owner completes the compliance review for each country). Both the profile country and the latest device country must be listed.
- **Abuse limits**: calls per day and per hour to the same person (`app_settings`), one call at a time per person, report a call with optional block.
- **No call content stored**: only metadata (times, duration, end reason, worst network quality).

## Admin dashboard (Phase 13)

- **Sign-in**: argon2id password plus mandatory TOTP (secret sealed with AES-GCM, codes single-use by step). Unknown emails and wrong passwords look the same. 5 failures lock the account for 15 minutes; 10 attempts per 15 minutes per IP on the auth routes.
- **Sessions**: random 256-bit tokens, only their SHA-256 stored; a new token after the second factor; 30-minute idle and 12-hour hard limit; httpOnly, SameSite=strict, Secure in production; disabling an admin, resetting their authenticator or changing a password ends sessions.
- **RBAC**: every admin route names one permission; routes without one are refused. The console hides what a role cannot do, the API enforces it.
- **Audit**: every action and every view of a member's details is logged with the admin, target and a keyed IP hash. Viewers of the log need `audit:read`.
- **Least data**: member search is by exact id or email or a name prefix; lists show no phone numbers, locations or messages. Review media uses 5-minute signed links.
- **Not yet**: IP allow-listing or a private network for the console (deployment), WebAuthn keys, approval for dangerous actions by a second admin.

## Ads and growth (Phase 12)

- **Ads never cover safety**: calls, reports, block and safety screens, verification and payments never show ads (route rules plus a guard). Consent comes first through Google UMP; non-personalised ads when declined.
- **Rewarded ads**: the app is never trusted. Rewards are paid only from AdMob's ECDSA-signed callback, verified against Google's published keys (cached 24 h, refetched for unknown key ids), once per transaction and capped per day.
- **Referral fraud**: one claim per account, only for new accounts, no self or mutual invites, shared-device claims rejected, inviter daily and monthly caps, rewards only after the new account is old enough, verified and has a real profile.
- **Analytics privacy**: whitelisted event names, tiny properties limited to short codes and numbers, no raw IPs, device ids or free text, synthetic accounts skipped, 180-day retention.
- **No deceptive engagement**: announcements are real staff-written messages, only link to in-app screens and can be dismissed; marketing pushes are opt-in.

## Live streaming (Phase 9)

- **Off until reviewed**: `live.enabled` is off and `live.allowedCountries` is empty; watching and hosting both need an allowed profile and device country.
- **Who can host**: verified members only by default, with a minimum account age; the host accepts the live safety rules before each stream; titles and comments refuse contact details.
- **Host moderation**: hide comments, turn comments off, mute or remove viewers (removed viewers cannot rejoin and their short viewer token is not renewed), take guests off screen. Guests come on screen only when the host accepts.
- **Blocks**: blocked people never see each other's streams; a block takes the other person out of the room at once.
- **Reports and escalation**: one report per person per stream; enough distinct reports flag the stream and queue a `live.escalated` event; moderators can terminate any stream at once (`live:terminate`), which is logged in `live_moderation_actions`.
- **No recording**: streams are not recorded and no cloud recording is configured. Comments are kept 30 days for safety review.
- **Not yet**: automated video moderation (provider snapshots), moderator alerts outside the logs, and provider-side kicking (removal relies on refusing token renewal within 10 minutes plus the app leaving the channel).

## Coins and gifts (Phase 11)

- **Server-only balances**: no endpoint accepts an amount to credit. Purchases are credited only from RevenueCat's verified webhook or REST API, once per store transaction (`UNIQUE (store, transaction_id)`).
- **Ledger integrity**: balances cannot go negative (check constraint and the `apply_coin_delta` function); `coin_ledger`, `gift_transactions` and `coin_admin_adjustments` reject updates and deletes by trigger (account deletion still cascades); every spend carries an idempotency key, and reusing a key for a different request is refused.
- **No transfers or cash-out**: members cannot send coins to each other; gifts are not credited to the recipient's wallet. Creator earnings and withdrawals are not built and their flag stays off.
- **Fraud controls**: daily spend limits (lower for new accounts), a per-minute gift limit, refunds after spending flag and then freeze the wallet, hourly ledger reconciliation, and gift-farming detection (many new accounts gifting one person). Flags are stored in `coin_fraud_flags` for review.
- **Admin adjustments**: only active `super_admin` or `finance` staff, with a written reason, through `pnpm --filter @minglo/worker coins:adjust`; each one writes `coin_admin_adjustments` and `admin_audit_logs`.

## Memberships and payments (Phase 10)

- **Server-side entitlements only**: the tier is read from `membership_grants`, which only verified RevenueCat webhooks, the RevenueCat REST API, admin grants and server promo codes can write. The app never reports what it bought; `/v1/billing/sync` ignores any body and asks RevenueCat.
- **Webhook authentication**: a shared Authorization secret (constant-time compare) and an optional HMAC-SHA256 signature over the raw body with a 5-minute timestamp window. With no secret configured the webhook refuses every call.
- **Idempotent and ordered**: each RevenueCat event id is applied once; an event older than the stored state does not change it. Failures are recorded and return 500 so RevenueCat retries.
- **Secrets**: `REVENUECAT_WEBHOOK_AUTH`, `REVENUECAT_WEBHOOK_SIGNING_SECRET` and `REVENUECAT_SECRET_API_KEY` stay on the server. The app ships only RevenueCat's public SDK keys.
- **Privacy**: subscriber attributes (which can hold an email or phone number) are not stored; no card or payment details ever reach Minglo.
- **Refunds and lapses**: a refund revokes the tier at once; a worker sweep closes subscriptions whose expiry event was missed and turns off incognito when the membership no longer includes it.

## Not yet implemented (tracked)

Admin authentication + MFA (Phase 13), admin UI for suspensions and media/verification review, automated image/video moderation provider, video transcoding, CSRF for admin mutations, media scanning, abuse detection, device attestation (Play Integrity / App Attest), certificate pinning decision, Sentry/OTel with PII scrubbing, penetration testing. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Reporting

Security issues: email the project owner privately. Do not open public issues for vulnerabilities.
