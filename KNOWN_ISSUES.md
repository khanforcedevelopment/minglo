# Known Issues & Incomplete Items

_Last updated: 2026-12-03 (end of Phase 1)._

## Not implemented (by design, later phases)

- No real authentication (Phase 2). Auth screens only navigate forward in dev preview; in non-dev builds they show "not available".
- Match, Discover, Messages, Live show synthetic labelled data in dev preview only; no backend endpoints exist for them yet.
- Subscription and wallet screens are previews; purchase buttons are disabled. No billing integration.
- Admin dashboard has **no authentication**; it is reachable only in non-production with `ADMIN_DEV_PREVIEW=true`. Users/moderation/finance/audit pages are placeholders.
- Realtime gateway has no auth; non-dev environments reject all connections (4401).
- Sentry / OpenTelemetry not wired yet (logger and request ids are in place).
- Terraform is a scaffold (provider pins only, no resources).

## Verification gaps

- **Not tested on a physical Android or iOS device**, and no native build (`expo run:android` / EAS) was run — the sandbox has no Android SDK or EAS account. Verified instead: Android Hermes JS bundle export succeeds, Jest component tests pass, and screens were visually checked via react-native-web screenshots (dark, light, Arabic).
- Load tests ran only locally on one container; no staging environment exists.
- `expo-doctor` could not run fully because docs.expo.dev / api.expo.dev are blocked in the sandbox.

## Known limitations

- Switching between LTR and RTL languages requires an app restart (React Native `I18nManager.forceRTL`); the app tells the user.
- Plus Jakarta Sans is bundled in the mobile app only; admin and landing use the system font stack for now.
- Legal pages (privacy, terms, community guidelines, child safety) are **drafts** and need legal review before any release.
- Landing download buttons show "Coming soon" until `NEXT_PUBLIC_*` download URLs are set; QR code appears only when an APK URL exists.
- Translations for ar/ur/es/fr/pt were written without professional review.
- `admin_audit_logs` partitions exist only up to 2027-01; a partition-maintenance job is needed (planned with the worker scheduler).
