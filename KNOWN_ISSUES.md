# Known Issues & Incomplete Items

_Last updated: 2026-12-12 (Phase 15)._

## Not implemented (by design, later phases)

- Live (Phase 9) is real but behind `live.enabled` and an empty country allow-list. Messaging (Phase 7) is real but behind `messaging.enabled`. Match (Phase 4) and Discover (Phase 5) are real but behind the `match.enabled` and `discover.enabled` flags; with a flag off, dev builds show the synthetic preview and other builds show "coming soon".
- Memberships (Phase 10) are real but behind `payments.subscriptions` and need RevenueCat keys.
- Minglo Coins and gifts (Phase 11) are real but behind `payments.coins` and `coins.gifts` and need the coin products in both stores and RevenueCat.
- Admin dashboard (Phase 13, in progress): sign-in with mandatory TOTP, overview counts, members, suspensions and bans, report queue and audit log work. Finance, configuration changes, content queues and admin management are not wired yet.
- Sentry / OpenTelemetry not wired yet (logger and request ids are in place).
- Terraform is a scaffold (provider pins only, no resources).

## Phase 2 (authentication) gaps

- **No real SMS or email delivery.** Twilio and Resend adapters exist but are off until the owner provides keys; the dev console provider prints codes to the worker log and refuses to run outside development/test. Until a provider is configured, phone and email sign-up cannot be used by real users.
- **Google Sign-In button is disabled in the app.** The API verifies Google ID tokens, but the mobile app needs a native Google sign-in SDK and OAuth client IDs (Android SHA-1, iOS, web) that do not exist yet.
- **Apple Sign-In is wired but untested on a device**; it needs an Apple Developer account and an iOS build. The button only shows on iOS.
- **No CAPTCHA widget in the app.** Server-side Turnstile/hCaptcha verification is ready, but `CAPTCHA_PROVIDER=none` by default, so high-risk sign-ups are refused instead of challenged.
- **Suspension/ban has no admin screen or endpoint yet** (service methods only, tested). Admin authentication is Phase 13.
- **Suspicious sign-in and deletion notifications** are recorded as outbox events only; push/email notifications arrive in Phase 6.
- **OTP messages** are in all 6 languages (Phase 15); the non-English copy has no native-speaker review yet.
- **Redis revocation check fails open**: if Redis is down, a revoked access token keeps working until it expires (max 15 minutes). Logged as a warning.
- **Country-based risk** needs a trusted edge header (`TRUSTED_COUNTRY_HEADER`, e.g. Cloudflare `cf-ipcountry`); without it only new-device + failed-attempts triggers step-up.
- **No device attestation** (Play Integrity / App Attest) yet; device limits rely on the app-generated installation id, which a determined abuser can reset by reinstalling.
- **Age assurance** is self-declared date of birth plus explicit 18+ confirmation. Document/selfie age verification for flagged accounts needs a provider decision (planned with verification in a later phase).

## Phase 3 (profiles) gaps

- **No admin review screens yet.** Photos, videos and selfie verifications stay `pending` in production until someone reviews them; the admin moderation and verification queues are planned for Phase 13 (`VerificationService.decide()` exists and is tested). Locally, `MODERATION_PROVIDER=dev_auto_approve` approves photos and videos (never verifications).
- **No automated content moderation** (nudity/violence detection). Needs a provider decision (e.g. AWS Rekognition, Hive, Sightengine) and cost approval.
- **Identity (document) verification is disabled**; it needs an external provider and legal review.
- **S3 storage driver is not tested against a real bucket.** Only the local driver was exercised (MinIO image could not be pulled in the sandbox). Needs a bucket and keys.
- **Intro video is not transcoded or thumbnailed**; MP4/MOV files are checked, metadata is neutralised and stored as uploaded. Flag `profile.introVideo` is off.
- **Selfie verification is off** (`verification.selfie`) until a review process exists.
- **Incognito** now shows the profile only to people the member liked (Phase 4).
- **Photo reordering** uses move earlier/later buttons, not drag and drop.
- **HEIC** is not accepted by the API; the image picker converts to JPEG on the device.
- **Dev synthetic cards** on Match/Discover still show verified badges from fake data (dev builds only).
- Prompt, interest and profile strings in ar/ur/es/fr/pt were written without professional review.

## Phase 4 (Minglo Match) gaps

- **`match.enabled` is off** by default (flag rule). Turn it on in `feature_flags` to use real matching.
- **No paid tiers yet**: billing is Phase 10. Entitlements come from `membership_grants` (admin/promo rows only), so Rewind, Boost, advanced filters and "who liked you" are locked for everyone until then. Free daily limits come from `defaultTierLimits` and the `limits.tiers` setting.
- **"Send a message"** after a match is visibly disabled until messaging (Phase 7).
- **No push or in-app notifications** for new matches or super likes yet; the outbox events (`match.created`, `match.super_liked`) are written but nothing consumes them.
- **Report review**: reports are stored with status `open`; the moderator queue UI is Phase 13.
- **"Online now"** filter means active in the last 10 minutes (from `last_active_at`), not a live presence check.
- **Ranking weights are a first version** and fixed in code; no A/B testing or learning yet. Candidate pool is capped at 1000 nearest/most recent people per request.
- **City filter** is an exact (case-insensitive) match on the profile's city text.
- The swipe deck, celebration and report screens were not tested on a device.

## Phase 5 (Minglo Discover) gaps

- **`discover.enabled` is off** by default.
- **Accepted message requests do not open a chat yet**; conversations arrive with messaging (Phase 7). The app says so.
- **No notifications** for follows, friend requests or message requests yet (outbox events are written).
- **"Online"** means active in the last 10 minutes; **"Recently active" sort** can shift slightly between pages while people come online (keyset on last activity).
- **Search** covers display names (prefix and fuzzy) and exact interest names; no full-text search over bios.
- **Free plan sees the latest 3 visitors**; seeing all needs a plan with `canSeeAllVisitors` (billing is Phase 10).
- Discover screens were checked by type-checking, lint and component tests only; no screenshots or device run this phase.

## Phase 6 (social) gaps

- **`social.feed` is off** by default; the optional `rewards.dailyCheckIn`, `social.achievements` and `social.rankings` flags are off too.
- **Mini-games are not built**; the `social.miniGames` flag exists and the app shows them as not available.
- **Video posts cannot be played in the feed yet** (the chat now has a player via `expo-video`; the feed card still shows length and a note). No transcoding or thumbnails; videos are the uploaded MP4 with metadata stripped.
- **Media moderation uses the dev provider** (auto-approve in development); a real provider is still needed (owner to-do).
- **Hashtags are ASCII only** (`a–z`, `0–9`, `_`); tags in Arabic or Urdu script are not indexed yet.
- **Mentions** are by user id from the client; the app has no mention picker yet, so mentions are only shown as highlighted text.
- **No notifications** for reactions, comments, mentions or shares yet (outbox events are written).
- **Member profiles do not list posts in the app yet**; the API route `GET /v1/users/:userId/posts` exists.
- Social screens were checked by type-checking, lint and component tests only; no screenshots or device run this phase.

## Phase 7 (messaging) gaps

- **`messaging.enabled` is off** by default.
- **Push notifications are not delivered yet**: the worker uses the `log` provider until the owner creates an EAS project and FCM/APNs credentials and sets `PUSH_PROVIDER=expo` (owner to-do). The app only registers for push when an EAS project id is configured.
- **Push is skipped while the recipient has any live socket** (presence key), even if the app is in the background on another device for up to the presence TTL.
- **Media moderation uses the dev provider**; recipients see "being checked" until approval. No video transcoding or thumbnails; voice notes are stored as uploaded M4A with metadata stripped.
- **Message search** uses `ILIKE` with a trigram index; it is not language-aware and does not rank results.
- **Delete for me** hides history up to that point; there is no "delete for everyone" on whole chats (unsend works per message).
- **No end-to-end encryption**: messages travel over TLS in production but are stored readable by the service (needed to review reports). Encryption at rest depends on the database host chosen later.
- Voice recording, video playback and push were checked by type-checking and unit tests only; not run on a device.

## Phase 8 (calls) gaps

- **Calling is off**: `calls.audio` and `calls.video` flags are off, `RTC_PROVIDER=none` until the owner creates an Agora project and sets `AGORA_APP_ID` / `AGORA_APP_CERTIFICATE`, and `calls.allowedCountries` is empty until the compliance review for each country is done.
- **No full-screen incoming call UI when the app is closed**: there is no CallKit (iOS) or ConnectionService / full-screen intent (Android) integration yet; a closed or backgrounded app gets a normal push notification, and tapping it opens the ringing screen. iOS VoIP push is not set up.
- **Needs a development build**: `react-native-agora` is a native module, so calls do not work in Expo Go; an EAS or local native build is required.
- **Never run with a real Agora project or on phones**: tokens are verified by decoding them in tests, but no real two-device call, network switch, Bluetooth headset or reconnect was tried.
- **Spending alerts are stored and logged only**: the outbox event `calls.spending_alert` has no email or admin notification yet (admin dashboard is Phase 13). Usage is estimated from call durations, not read from the Agora usage API.
- Caller sees "ringing" for the whole ring time even if the callee's phone is offline (no delivery receipt for the ring push).

## Phase 14 (analytics and experiments) gaps

- **Postgres only**: no event warehouse or streaming pipeline; fine for early traffic, revisit in Phase 16.
- **No statistics**: the console shows exposures per variant, not conversion or significance. Conversion goals per experiment are not built.
- **No screen uses an experiment yet**: `useExperiment` exists but no feature is wired to a variant.
- **Analytics events** are only the onboarding whitelist; feature-usage events are not collected.

## Phase 13 (admin dashboard) gaps

- **Never run on a real server**: tested with integration tests and one local browser run (Playwright, local API and `next start`). Host it on a private network or behind an IP allow-list; it should never be on the public internet.
- **Not in the console yet**: message reports with message context, appeals, intro video and post media review (photos, selfies and post text are), editing app settings (flags work; settings are read-only), refunds (the stores handle them), membership grants, and charts over time. Analyst and infrastructure views are the Phase 1 health page.
- **Admin sessions** are not cleaned up by a job yet (expired rows stay until a later cleanup task).
- **No second-admin approval** for bans or large coin adjustments, and no WebAuthn keys.

## Phase 12 (ads and growth) gaps

- **All off**: `ads.enabled`, `ads.rewarded`, `ads.interstitial`, `growth.referrals`, `growth.welcomeReward`, `growth.announcements` and `analytics.onboarding` are off. Dev builds use Google's public test ad units only; there is no AdMob account or real unit id yet.
- **AdMob SSV not tried with a real callback**: the ECDSA check follows Google's documented format (signature over the query string before `&signature=`, keys from `verifier-keys.json`) and was tested with a local key server and self-signed callbacks. Whether Google signs the raw or decoded query must be confirmed on the first real callback.
- **No ads on a device**: native, interstitial and rewarded ads and the UMP consent form were not seen on a phone. iOS App Tracking Transparency text is set but untested.
- **Invite links need a domain**: `growth.inviteBaseUrl` is a placeholder (`minglo.example`). Android App Links and iOS universal links need the real domain with `assetlinks.json` / `apple-app-site-association`; until then only `minglo://invite/<code>` opens the app.
- **Referral fraud is heuristic**: same device (installation hash) and inviter caps are enforced; same network is not checked because raw IPs are not stored. Rejected referrals can only be reviewed with SQL until the admin dashboard (Phase 13).
- **Announcements are managed with SQL** until the admin dashboard; no campaign push sending yet (marketing pushes are opt-in and there is no sender).
- **Push categories** cover messages, matches, calls and gifts; social, live and rewards toggles are stored but those pushes do not exist yet.

## Phase 11 (coins and gifts) gaps

- **Purchases and gifts are off**: `payments.coins` and `coins.gifts` are off and no coin products exist in the stores or RevenueCat yet. The wallet shows the balance, packages without prices and a notice.
- **Never run against real RevenueCat or the stores**: coin credits and refunds follow RevenueCat's documented `NON_RENEWING_PURCHASE` events and REST `non_subscriptions` fields and were tested with signed sample events and a local stand-in.
- **Refund shortfall**: if a member already spent refunded coins, the balance goes to zero (never negative), the shortfall is recorded and the wallet is flagged and frozen after the set number of refunds. Unfreezing is SQL-only until the admin dashboard (Phase 13).
- **Fraud review has no screen yet**: `coin_fraud_flags` and admin adjustments are handled with SQL and the `coins:adjust` command until Phase 13.
- **Profile customization with coins** is not built (`coins.customization` off, shown as coming soon). Profile gifts work through the API but the profile screen has no gift button yet; chat and live do.
- **Creator earnings and withdrawals** are not built and `creator.earnings` must stay off; recipients get the gift, not coins.
- **Gift animations** are original simple icon animations, not tested on a device.
- **Legal**: virtual currency terms, store rules for consumables and local gambling/consumer rules need a legal review before launch.

## Phase 10 (memberships) gaps

- **Purchases are off**: `payments.subscriptions` and `payments.promoCodes` are off, and no RevenueCat project, App Store Connect or Google Play products exist yet. Until the owner creates them and sets the keys, the paywall shows plans and says purchases are not available.
- **Never run against real RevenueCat or the stores**: the webhook and REST handling follow RevenueCat's documented event fields and were tested with signed sample events and a local stand-in for the REST API. The REST v1 subscriber field names come from RevenueCat's docs and need a real sandbox purchase to confirm.
- **Product ids must match**: the 18 default ids (`minglo_gold_monthly` on the App Store, `minglo_gold:monthly` on Google Play, and so on) must be created with the same names in the stores, or updated in `membership_products`.
- **Prices**: shown only from the store SDK (localized). `last_price_usd` is recorded from production purchase events for finance; there is no server price list.
- **Promotional offers**: server promo codes work. Store-side promotional and win-back offers and introductory prices are configured in the stores and shown through the SDK; Minglo does not create them.
- **Profile customization (VIP)** is listed as coming soon and its flag stays off; nothing is built yet.
- **Upgrades and downgrades** between tiers are applied when the store reports the new period (RENEWAL or INITIAL_PURCHASE); `PRODUCT_CHANGE` events are logged and not acted on.
- **No admin tools yet**: promo codes, products and failed billing events are managed with SQL until the admin dashboard (Phase 13).
- **Incognito clean-up runs every 15 minutes**, so a lapsed VIP can stay incognito for up to 15 minutes (plus the 6-hour missed-webhook window when no expiry event arrives).

## Phase 9 (live) gaps

- **Live is off**: `live.enabled` is off, `RTC_PROVIDER=none` until Agora keys are set, and `live.allowedCountries` is empty until the owner completes the safety, moderation and regional compliance review.
- **No automated video moderation**: only reports, escalation, host tools and moderator termination. An image-snapshot moderation provider (e.g. Agora's extension or Hive) is not integrated.
- **Moderator alerts go to logs only**: `live.escalated` is logged as a warning; there is no admin queue or paging until the admin dashboard (Phase 13). Termination is a command-line tool for now.
- **Removal is not provider-enforced**: a removed viewer leaves the room and their token is not renewed (at most 10 minutes), but the Agora "kicking rule" REST API is not called.
- **Gifts are not available**: the gift button explains that gifts arrive with Minglo Coins (Phase 11). Optional features (battles, challenges, top supporters, rankings, achievements, multi-host rooms) have flags that stay off and are not built.
- **No CDN/HLS output**: viewers watch through Agora's live channel; RTMP push to a CDN for very large audiences is not set up.
- **Viewer counts are approximate**: counted from heartbeats every 30 s; trending order uses that count.
- **Calls and Live share one RTC engine**: being in a call and a live stream at the same time is not supported and not blocked server-side.
- Never run with a real Agora project or on phones; the live room UI was checked by type-checking and unit tests only.

## Verification gaps

- **Not tested on a physical Android or iOS device** (Phase 1–5 screens; camera, image picker and location only run on a device), and no native build (`expo run:android` / EAS) was run — the sandbox has no Android SDK or EAS account. Verified instead: Android Hermes JS bundle export succeeds, Jest component tests pass, and screens were visually checked via react-native-web screenshots (dark, light, Arabic).
- Load tests ran only locally on one container; no staging environment exists.
- `expo-doctor` could not run fully because docs.expo.dev / api.expo.dev are blocked in the sandbox.

## Known limitations

- Switching between LTR and RTL languages requires an app restart (React Native `I18nManager.forceRTL`); the app tells the user.
- Plus Jakarta Sans is bundled in the mobile app only; admin and landing use the system font stack for now.
- Legal pages (privacy, terms, community guidelines, child safety) are **drafts** and need legal review before any release.
- Landing download buttons show "Coming soon" until `NEXT_PUBLIC_*` download URLs are set; QR code appears only when an APK URL exists.
- Translations for ar/ur/es/fr/pt were written without professional review.

## Phase 15 (internationalisation) gaps

- No native-speaker review of ar, ur, es, fr, pt yet (app strings, store listings, OTP messages, iOS permission prompts).
- Digits are Western (0-9) in every language by decision; Arabic-Indic digits are not offered.
- Android permission dialogs are system text; the app name on Android is not localized (the brand name is the same in every language).
- Compact counts use `Intl` compact notation where the engine supports it, otherwise the English short form (1.2K).
- RTL layouts were checked in code and by test only, not on a device.
