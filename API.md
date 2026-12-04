# API

Base URL (local): `http://localhost:4000`. OpenAPI spec: `docs/openapi.json` (regenerate with `pnpm --filter @minglo/api build && pnpm --filter @minglo/api openapi`). Swagger UI at `/docs` when `ENABLE_API_DOCS=true` and not production.

## Implemented in Phase 1

| Method | Path             | Purpose                                                                                                                                                             |
| ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`        | Liveness. Always 200 while the process runs.                                                                                                                        |
| GET    | `/ready`         | Readiness: checks Postgres and Redis (2 s timeout each). 503 when a dependency is down or the instance is draining. Error details never include connection strings. |
| GET    | `/v1/version`    | Service version, environment, minimum supported app version.                                                                                                        |
| GET    | `/v1/app-config` | Public feature flags and public app settings (Redis-cached 30 s). Used by the app to gate features such as Live.                                                    |

## Authentication (Phase 2)

All responses that sign a user in have the shape `AuthResult` (`packages/types`):

- `{ status: 'authenticated', tokens, user }`: `tokens.accessToken` is an Ed25519-signed JWT (15 min), `tokens.refreshToken` is an opaque rotating token (30 days, session hard limit 90 days).
- `{ status: 'challenge_required', reason, challenge }`: a code was sent. `reason` is `verify_contact`, `otp_login` or `suspicious_login`. Send it to `POST /v1/auth/otp/verify`.
- `{ status: 'mfa_required', mfaToken }`: send an authenticator or recovery code to `POST /v1/auth/mfa/verify`.
- `{ status: 'registration_required', socialToken }`: Google/Apple sign-in for a new person; finish with `POST /v1/auth/social/complete`.

| Method | Path                       | Purpose                                                           | Per-IP limit |
| ------ | -------------------------- | ----------------------------------------------------------------- | ------------ |
| POST   | `/v1/auth/register/email`  | Profile + email + password + device; sends a code                 | 10 / 10 min  |
| POST   | `/v1/auth/register/phone`  | Profile + phone + device; sends an SMS code                       | 10 / 10 min  |
| POST   | `/v1/auth/otp/verify`      | Verify a registration, login or step-up code                      | 30 / 10 min  |
| POST   | `/v1/auth/otp/resend`      | New code for an open challenge (60 s cooldown, max 5 sends)       | 10 / 10 min  |
| POST   | `/v1/auth/login/email`     | Email + password                                                  | 20 / 10 min  |
| POST   | `/v1/auth/login/phone`     | Request an SMS sign-in code (same response for unknown numbers)   | 10 / 10 min  |
| POST   | `/v1/auth/mfa/verify`      | Complete sign-in with TOTP or recovery code                       | 20 / 10 min  |
| POST   | `/v1/auth/social/google`   | Google ID token                                                   | 20 / 10 min  |
| POST   | `/v1/auth/social/apple`    | Apple identity token + raw nonce                                  | 20 / 10 min  |
| POST   | `/v1/auth/social/complete` | Create the account after social sign-in (profile + consent)       | 10 / 10 min  |
| POST   | `/v1/auth/refresh`         | Rotate refresh token; reusing an old token revokes the session    | 60 / 10 min  |
| POST   | `/v1/auth/password/forgot` | Send reset code (same response whether or not the account exists) | 5 / 10 min   |
| POST   | `/v1/auth/password/reset`  | Code + new password; signs out every device                       | 10 / 10 min  |
| POST   | `/v1/auth/logout`          | Revoke the current session (bearer)                               | global       |

Signed-in (`Authorization: Bearer <accessToken>`):

| Method        | Path                                                | Purpose                                           |
| ------------- | --------------------------------------------------- | ------------------------------------------------- |
| GET           | `/v1/me`                                            | Account summary (`AuthUser`)                      |
| GET           | `/v1/me/sessions`                                   | Signed-in devices                                 |
| DELETE        | `/v1/me/sessions/:id`                               | Sign out one device                               |
| POST          | `/v1/me/sessions/revoke-others`                     | Sign out every other device                       |
| POST          | `/v1/me/password`                                   | Change password (signs out other devices)         |
| POST          | `/v1/me/mfa/totp/setup` · `/enable` · `/disable`    | Authenticator app (TOTP) two-step verification    |
| POST          | `/v1/me/mfa/recovery-codes`                         | Replace the 10 recovery codes                     |
| POST          | `/v1/me/email` · `/email/verify`                    | Change email with a code sent to the new address  |
| POST          | `/v1/me/phone` · `/phone/verify`                    | Change phone with an SMS code                     |
| POST / DELETE | `/v1/me/identities` · `/v1/me/identities/:provider` | Link / unlink Google or Apple                     |
| POST / DELETE | `/v1/me/deletion`                                   | Schedule (30-day grace) / cancel account deletion |

Auth error codes include `INVALID_CREDENTIALS`, `INVALID_CODE` (with `attemptsLeft`), `ACCOUNT_EXISTS`, `ACCOUNT_EXISTS_LINK_REQUIRED`, `DISPOSABLE_EMAIL`, `DEVICE_ACCOUNT_LIMIT`, `CAPTCHA_REQUIRED`, `ACCOUNT_TEMPORARILY_LOCKED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`, `PROVIDER_NOT_CONFIGURED`.

In development only, `OTP_DEV_ECHO=true` adds `challenge.devCode` to responses so you can test without a provider; it is ignored in every other environment.

## Profiles, media and verification (Phase 3)

All routes need a signed-in user (`Authorization: Bearer`).

| Method        | Path                                            | Purpose                                                                                                                            |
| ------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| GET / PATCH   | `/v1/profiles/me`                               | Own profile with completion %, missing items, privacy, preferences, verification state. PATCH is partial (date of birth is fixed). |
| PATCH         | `/v1/profiles/me/preferences`                   | Discovery preferences (interested in, age range, max distance).                                                                    |
| PATCH         | `/v1/profiles/me/privacy`                       | `showInDiscovery`, `hideDistance`, `hideOnlineStatus`, `incognito`, `paused`.                                                      |
| PUT / DELETE  | `/v1/profiles/me/location`                      | Approximate location (stored server-side only, never returned). 30 updates/hour.                                                   |
| PUT           | `/v1/profiles/me/prompts`                       | Up to 3 prompt answers.                                                                                                            |
| GET           | `/v1/profiles/me/preview`                       | Own profile exactly as others see it.                                                                                              |
| POST / DELETE | `/v1/profiles/me/share-link`                    | Create (or reuse) / revoke the share link.                                                                                         |
| GET           | `/v1/profiles/options`                          | Interest, prompt and language catalogues.                                                                                          |
| GET           | `/v1/profiles/share/:code`                      | Open a shared profile (signed-in members only).                                                                                    |
| GET           | `/v1/profiles/:userId`                          | Another member's public profile (approved photos only; 404 when paused, incognito, hidden or not active).                          |
| POST          | `/v1/media/uploads`                             | Upload ticket: short-lived signed PUT URL. 60/hour.                                                                                |
| POST          | `/v1/profiles/me/photos`                        | Turn an upload into a photo (optional crop as fractions). Max 9.                                                                   |
| PUT           | `/v1/profiles/me/photos/order`                  | Reorder photos.                                                                                                                    |
| DELETE        | `/v1/profiles/me/photos/:id`                    | Remove a photo (file deleted by the worker).                                                                                       |
| PUT / DELETE  | `/v1/profiles/me/video`                         | Intro video, MP4/MOV up to 30 s (flag `profile.introVideo`).                                                                       |
| POST          | `/v1/profiles/me/verification/selfie/challenge` | Random pose, valid 10 minutes (flag `verification.selfie`).                                                                        |
| POST          | `/v1/profiles/me/verification/selfie`           | Submit the selfie upload for human review.                                                                                         |
| POST          | `/v1/profiles/me/verification/identity`         | `FEATURE_DISABLED` / `PROVIDER_NOT_CONFIGURED` until a provider is chosen.                                                         |

With `STORAGE_DRIVER=local` (development/test only) the API also serves `PUT /v1/media/upload/:token` and `GET /v1/media/files/:token` with HMAC-signed, expiring tokens. With `s3` the URLs are presigned by the storage service.

Profile error codes: `INVALID_IMAGE`, `PHOTO_LIMIT`, `DUPLICATE_PHOTO`, `CONTACT_INFO_NOT_ALLOWED`, `FEATURE_DISABLED`, `PHOTO_REQUIRED`, `VERIFICATION_PENDING`, `ALREADY_VERIFIED`, `VIDEO_TOO_LONG`, `VIDEO_TOO_SHORT`, `INVALID_VIDEO`, `UPLOAD_TOO_LARGE`, `UPLOAD_NOT_FOUND`, `UPLOAD_MISSING`, `UPLOAD_RATE_LIMITED`, `CHALLENGE_EXPIRED`, `PROFILE_UNAVAILABLE`.

Not implemented yet: messaging, payments, admin review endpoints.

## Minglo Match and safety (Phase 4)

All routes need a signed-in user. Match routes return `FEATURE_DISABLED` (403) while the `match.enabled` flag is off; block and report routes always work.

| Method     | Path                    | Purpose                                                                                                                                             |
| ---------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET        | `/v1/match/candidates`  | Ranked candidates (`cursor`, `limit` 1–20). Cursor is opaque and keeps a score snapshot so pages do not shift.                                      |
| POST       | `/v1/match/swipes`      | `{ targetId, action: pass \| like \| super_like }`. Returns the match when both people liked each other, plus the remaining quota.                  |
| POST       | `/v1/match/rewind`      | Undo the last swipe within 24 h (entitlement `canRewind`). Not possible when that swipe made a match.                                               |
| POST       | `/v1/match/boost`       | Start a profile boost (`match.boostMinutes`, monthly entitlement).                                                                                  |
| GET        | `/v1/match/quota`       | Tier, likes/super likes/boosts left, entitlements, active boost, reset time.                                                                        |
| GET / PUT  | `/v1/match/filters`     | Advanced filters (country, city, online, recently active, verified, languages, interests, goals). Applied only when the tier has `advancedFilters`. |
| GET        | `/v1/match/matches`     | Active matches, newest first, keyset cursor.                                                                                                        |
| DELETE     | `/v1/match/matches/:id` | Unmatch (204).                                                                                                                                      |
| GET        | `/v1/match/likes`       | Who liked you: count for everyone, profiles only with `canSeeWhoLikedYou`.                                                                          |
| GET / POST | `/v1/blocks`            | List / block a member (block also ends any match).                                                                                                  |
| DELETE     | `/v1/blocks/:userId`    | Unblock (204).                                                                                                                                      |
| POST       | `/v1/reports`           | Report a member (`reason`, `details`, `context`, `alsoBlock`). 20 per day.                                                                          |

Match error codes: `FEATURE_DISABLED`, `PROFILE_UNAVAILABLE`, `ALREADY_SWIPED`, `LIKE_LIMIT_REACHED`, `SUPER_LIKE_LIMIT_REACHED`, `PREMIUM_REQUIRED`, `NOTHING_TO_REWIND`, `REWIND_NOT_POSSIBLE`, `BOOST_ACTIVE`, `BOOST_LIMIT_REACHED`, `MATCH_NOT_FOUND`, `USER_NOT_FOUND`, `REPORT_RATE_LIMITED`.

## Minglo Discover (Phase 5)

All routes need a signed-in user and return `FEATURE_DISABLED` while `discover.enabled` is off (except `GET/PUT /v1/discover/settings`). Opening a profile (`GET /v1/profiles/:userId`) records a visit when Discover is on, unless the viewer is incognito or does not share visits.

| Method       | Path                                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET          | `/v1/discover`                                          | People grid. `section` (`for_you`, `nearby`, `online`, `new`, `worldwide`, `verified`), `mode` (`dating`, `friendship`), `sort` (`recommended`, `distance`, `active`, `newest`), filters `countryCodes`, `city`, `distanceKm`, `onlineOnly`, `verifiedOnly`, `ageMin`, `ageMax`, `languages`, `interests`, `goals` (lists comma separated), `cursor`, `limit` ≤ 30. Returns `needsLocation` when nearby has no location. |
| GET          | `/v1/discover/search`                                   | `q` (2–50 chars): name (prefix + trigram) or interest. 30/min.                                                                                                                                                                                                                                                                                                                                                           |
| GET          | `/v1/discover/visitors`                                 | Visitors in the last 30 days (latest 3 on free, all on plans with `canSeeAllVisitors`).                                                                                                                                                                                                                                                                                                                                  |
| GET / PUT    | `/v1/discover/settings`                                 | `mode` (dating / friendship / both), `shareVisits`, `messageRequests` (everyone / verified / nobody), `friendRequests` (everyone / nobody).                                                                                                                                                                                                                                                                              |
| GET          | `/v1/discover/relationship/:userId`                     | Follow, favourite, friendship, request and match state plus follower counts.                                                                                                                                                                                                                                                                                                                                             |
| GET          | `/v1/discover/{following,followers,favourites,friends}` | People lists, keyset cursor.                                                                                                                                                                                                                                                                                                                                                                                             |
| PUT / DELETE | `/v1/discover/following/:userId`                        | Follow / unfollow (204).                                                                                                                                                                                                                                                                                                                                                                                                 |
| PUT / DELETE | `/v1/discover/favourites/:userId`                       | Private favourite (204).                                                                                                                                                                                                                                                                                                                                                                                                 |
| DELETE       | `/v1/discover/friends/:userId`                          | Remove a friend (204).                                                                                                                                                                                                                                                                                                                                                                                                   |
| GET / POST   | `/v1/friend-requests`                                   | List (`box=incoming\|outgoing`) / send. Sending back to someone who already asked accepts.                                                                                                                                                                                                                                                                                                                               |
| POST         | `/v1/friend-requests/:id/{accept,decline,cancel}`       | Respond (204).                                                                                                                                                                                                                                                                                                                                                                                                           |
| GET / POST   | `/v1/message-requests`                                  | List / send `{ userId, body ≤ 300 }`. Daily limit per tier.                                                                                                                                                                                                                                                                                                                                                              |
| POST         | `/v1/message-requests/:id/{accept,decline,cancel}`      | Respond (204).                                                                                                                                                                                                                                                                                                                                                                                                           |

Discover error codes: `FEATURE_DISABLED`, `PROFILE_UNAVAILABLE`, `ALREADY_FRIENDS`, `FRIEND_REQUESTS_OFF`, `FRIEND_REQUEST_LIMIT_REACHED`, `MESSAGE_REQUESTS_OFF`, `VERIFIED_ONLY`, `REQUEST_EXISTS`, `REQUEST_DECLINED_RECENTLY`, `MESSAGE_REQUEST_LIMIT_REACHED`, `ALREADY_MATCHED`, `CONTACT_INFO_NOT_ALLOWED`, `REQUEST_NOT_FOUND`.

## Social feed and communities (Phase 6)

All routes need a signed-in user and return `FEATURE_DISABLED` while `social.feed` is off. Lists use opaque cursors (`cursor`, `limit` ≤ 30) except trending, whose cursor is an offset into a cached ranking. Posts that are not visible to the caller return `POST_NOT_FOUND`.

| Method               | Path                               | Purpose                                                                                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                  | `/v1/feed`                         | Home feed: your posts, people you follow (fan-out on write, plus read-time merge for very popular authors) and your communities, newest first.                                                                                                                                                                  |
| GET                  | `/v1/feed/trending`                | Public posts from the last 48 h ranked by engagement and age (cached 120 s, filtered per viewer).                                                                                                                                                                                                               |
| GET                  | `/v1/hashtags/trending`            | Top 20 hashtags in the last 48 h.                                                                                                                                                                                                                                                                               |
| GET                  | `/v1/hashtags/:tag/posts`          | Posts with a hashtag.                                                                                                                                                                                                                                                                                           |
| GET                  | `/v1/communities`                  | Interest communities, yours first, with member count and `joined`.                                                                                                                                                                                                                                              |
| PUT / DELETE         | `/v1/communities/:slug/membership` | Join or leave.                                                                                                                                                                                                                                                                                                  |
| GET                  | `/v1/communities/:slug/posts`      | Posts in a community.                                                                                                                                                                                                                                                                                           |
| GET                  | `/v1/users/:userId/posts`          | A member's posts that you are allowed to see.                                                                                                                                                                                                                                                                   |
| GET                  | `/v1/saved-posts`                  | Your saved posts (private).                                                                                                                                                                                                                                                                                     |
| POST                 | `/v1/posts`                        | `body` ≤ 2000, `visibility` (`public`, `followers`, `friends`, `private`), `mediaUploadIds` (up to 10 photos or one video ≤ 60 s), `community`, `mentions`. Contact details rejected; hourly limit `social.postsPerHour`. Media posts stay `pending` (visible only to the author) until every file is approved. |
| GET / PATCH / DELETE | `/v1/posts/:id`                    | Read, edit text or visibility, delete (soft delete; media queued for removal).                                                                                                                                                                                                                                  |
| POST                 | `/v1/posts/:id/share`              | Share someone else's public post (shares always point at the original).                                                                                                                                                                                                                                         |
| PUT / DELETE         | `/v1/posts/:id/reaction`           | `reaction`: `like`, `love`, `haha`, `wow`, `sad`, `celebrate`.                                                                                                                                                                                                                                                  |
| PUT / DELETE         | `/v1/posts/:id/saved`              | Save or unsave.                                                                                                                                                                                                                                                                                                 |
| POST                 | `/v1/posts/:id/report`             | `reason`, `details`. One report per person per post; `social.autoHideReports` distinct reports send the post back to review.                                                                                                                                                                                    |
| GET / POST           | `/v1/posts/:id/comments`           | Oldest first; `parentId` for one level of replies. Contact details rejected.                                                                                                                                                                                                                                    |
| DELETE               | `/v1/comments/:id`                 | Your comment, or any comment on your post.                                                                                                                                                                                                                                                                      |
| GET                  | `/v1/rewards`                      | Points, streak, achievements, ranking opt-in.                                                                                                                                                                                                                                                                   |
| POST                 | `/v1/rewards/check-in`             | Daily check-in (flag `rewards.dailyCheckIn`). Points are collectible only, never cash.                                                                                                                                                                                                                          |
| PUT                  | `/v1/rewards/settings`             | `showInRankings` (default off).                                                                                                                                                                                                                                                                                 |
| GET                  | `/v1/rankings`                     | Weekly popularity among members who opted in (flag `social.rankings`).                                                                                                                                                                                                                                          |

## Conventions

- Errors: `{ "error": { "code": string, "message": string, "requestId": string, "details"?: object } }`.
- Every response carries `x-request-id` (client-supplied value is sanitized, else generated).
- Rate limiting: Redis-backed (`ratelimit:api:*`), `x-ratelimit-*` headers, 429 mapped to `RATE_LIMITED`.
- Versioned under `/v1`. Breaking changes go to `/v2`; the app enforces `MIN_SUPPORTED_APP_VERSION`.
- Pagination: cursor-based (`cursor`, `limit` ≤ 100). Mutations will require `Idempotency-Key` (schema ready in `packages/validation`).

## Realtime protocol (`ws://localhost:4100/ws`)

JSON frames `{ "type": string, "id"?: string, "data"?: unknown }`, max 16 KB. Server sends `hello` on connect; the client must send `{ "type": "auth", "data": { "accessToken" } }` within 10 s, then gets `welcome` with `userId` and `expiresAt`. The socket is closed (4401) when the token expires unless the client re-sends `auth` with a fresh token, and within one heartbeat of the session being revoked; `ping` → `pong`; other types → `error: NOT_IMPLEMENTED`. Close codes: 1012 restart/drain, 1013 at capacity, 4401 unauthorized, 1009 frame too large.
