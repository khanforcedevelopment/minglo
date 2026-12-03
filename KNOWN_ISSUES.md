# Known Issues & Incomplete Items

_Last updated: 2026-12-03 (end of Phase 2)._

## Not implemented (by design, later phases)

- Match, Discover, Messages, Live show synthetic labelled data in dev preview only; no backend endpoints exist for them yet.
- Subscription and wallet screens are previews; purchase buttons are disabled. No billing integration.
- Admin dashboard has **no authentication**; it is reachable only in non-production with `ADMIN_DEV_PREVIEW=true`. Users/moderation/finance/audit pages are placeholders.
- Sentry / OpenTelemetry not wired yet (logger and request ids are in place).
- Terraform is a scaffold (provider pins only, no resources).

## Phase 2 (authentication) gaps

- **No real SMS or email delivery.** Twilio and Resend adapters exist but are off until the owner provides keys; the dev console provider prints codes to the worker log and refuses to run outside development/test. Until a provider is configured, phone and email sign-up cannot be used by real users.
- **Google Sign-In button is disabled in the app.** The API verifies Google ID tokens, but the mobile app needs a native Google sign-in SDK and OAuth client IDs (Android SHA-1, iOS, web) that do not exist yet.
- **Apple Sign-In is wired but untested on a device**; it needs an Apple Developer account and an iOS build. The button only shows on iOS.
- **No CAPTCHA widget in the app.** Server-side Turnstile/hCaptcha verification is ready, but `CAPTCHA_PROVIDER=none` by default, so high-risk sign-ups are refused instead of challenged.
- **Suspension/ban has no admin screen or endpoint yet** (service methods only, tested). Admin authentication is Phase 13.
- **Suspicious sign-in and deletion notifications** are recorded as outbox events only; push/email notifications arrive in Phase 6.
- **OTP message templates are English only.**
- **Redis revocation check fails open**: if Redis is down, a revoked access token keeps working until it expires (max 15 minutes). Logged as a warning.
- **Country-based risk** needs a trusted edge header (`TRUSTED_COUNTRY_HEADER`, e.g. Cloudflare `cf-ipcountry`); without it only new-device + failed-attempts triggers step-up.
- **No device attestation** (Play Integrity / App Attest) yet; device limits rely on the app-generated installation id, which a determined abuser can reset by reinstalling.
- **Age assurance** is self-declared date of birth plus explicit 18+ confirmation. Document/selfie age verification for flagged accounts needs a provider decision (planned with verification in a later phase).

## Verification gaps

- **Not tested on a physical Android or iOS device** (Phase 1 and Phase 2 screens), and no native build (`expo run:android` / EAS) was run — the sandbox has no Android SDK or EAS account. Verified instead: Android Hermes JS bundle export succeeds, Jest component tests pass, and screens were visually checked via react-native-web screenshots (dark, light, Arabic).
- Load tests ran only locally on one container; no staging environment exists.
- `expo-doctor` could not run fully because docs.expo.dev / api.expo.dev are blocked in the sandbox.

## Known limitations

- Switching between LTR and RTL languages requires an app restart (React Native `I18nManager.forceRTL`); the app tells the user.
- Plus Jakarta Sans is bundled in the mobile app only; admin and landing use the system font stack for now.
- Legal pages (privacy, terms, community guidelines, child safety) are **drafts** and need legal review before any release.
- Landing download buttons show "Coming soon" until `NEXT_PUBLIC_*` download URLs are set; QR code appears only when an APK URL exists.
- Translations for ar/ur/es/fr/pt were written without professional review.
- `admin_audit_logs` partitions exist only up to 2027-01; a partition-maintenance job is needed (planned with the worker scheduler).
