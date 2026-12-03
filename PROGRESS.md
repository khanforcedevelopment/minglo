# Progress

## Phase 2 — Authentication and account security · status: complete, awaiting owner approval (2026-12-03)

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
