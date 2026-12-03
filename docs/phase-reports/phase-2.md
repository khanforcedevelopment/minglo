# Phase Completion Report — Phase 2: Authentication and Account Security

Date: 2026-12-03 · Repo: https://github.com/khanforcedevelopment/minglo (branch `phase-2-auth`, delivered as a pull request) · Status: **awaiting owner approval**

## 1. Completed features

| Requirement                       | Status                                    | Where                                                                                 |
| --------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------- |
| Email registration                | Done                                      | `POST /v1/auth/register/email` + code to email                                        |
| Phone number registration         | Done (dev delivery only)                  | `POST /v1/auth/register/phone` + SMS code                                             |
| OTP verification                  | Done                                      | 6 digits, 10 min, 5 attempts, resend cooldown, send limits                            |
| Google Sign-In                    | API done; app button disabled             | Needs Google OAuth client IDs + native SDK                                            |
| Apple Sign-In                     | API + iOS button done; untested on device | Needs Apple Developer account                                                         |
| Password recovery                 | Done                                      | forgot/reset with code; signs out all devices                                         |
| Secure sessions                   | Done                                      | Ed25519 JWT (15 min) + server sessions (90-day cap)                                   |
| Refresh token rotation            | Done                                      | Reuse of an old token revokes the session                                             |
| Device management                 | Done                                      | Session list, sign out one / all others (app Security screen)                         |
| Suspicious login detection        | Done                                      | New device + new country or failed attempts → step-up code                            |
| Account recovery                  | Done                                      | Password reset by email or phone; MFA recovery codes                                  |
| Optional MFA                      | Done                                      | TOTP authenticator + 10 recovery codes                                                |
| Email verification                | Done                                      | At sign-up and on email change                                                        |
| Phone verification                | Done                                      | At sign-up and on phone change                                                        |
| Account suspension                | Service done, tested                      | No admin screen/endpoint until admin auth (Phase 13)                                  |
| Account deletion                  | Done                                      | 30-day grace, cancel, worker hard-delete                                              |
| Registration fields               | Done                                      | Display name, DOB, gender, country, discovery preferences, terms + privacy acceptance |
| Under-18 prohibition              | Done                                      | Validation, API and DB trigger; explicit 18+ consent stored                           |
| Auth rate limiting                | Done                                      | Per-route Redis limits, lockout, per-IP login limit                                   |
| CAPTCHA / risk-based challenges   | Server done                               | Turnstile/hCaptcha ready; no app widget yet, so high-risk sign-ups are refused        |
| Duplicate account abuse detection | Done                                      | Normalised email, device account cap, unique social subjects                          |
| Registration abuse prevention     | Done                                      | Disposable email block, IP velocity risk score, device cap                            |
| Consent tracking                  | Done                                      | Append-only `consent_records` (terms, privacy, age confirmation, version)             |
| No exposed secrets                | Done                                      | Hashed/sealed at rest; keys only in gitignored `.env`                                 |

Also: realtime gateway now requires a valid access token (first frame) and drops revoked sessions; mobile app has real sign-up, sign-in, OTP, MFA, password reset and a Security screen, in all 6 languages.

## 2. Incomplete / not done

- **No real SMS or email sending.** Per the owner's choice, the dev console provider is used; Twilio and Resend adapters exist but are off until keys are provided. Real users cannot sign up until a provider is configured.
- **Google button disabled in the app** (needs OAuth client IDs + native SDK). **Apple not tested on a device.**
- **No CAPTCHA widget in the app**; **no admin UI for suspensions**.
- **Age assurance beyond self-declaration** (document/selfie check for flagged accounts) needs a provider decision; not built.
- Suspicious-login and deletion **notifications** are only queued as events (Phase 6).
- OTP message text is English only.
- **Not tested on a physical Android or iOS device; no native build.** Phase 2 screens were type-checked, linted, unit-tested and bundled for Android, but not visually checked in this phase.

## 3. Files

~80 files. New: `apps/api/src/auth/*` (16 files), `apps/api/src/common/{app-error,request-context,zod-validation.pipe}.ts`, `apps/worker/src/{delivery/*,maintenance.ts}`, `apps/realtime/src/auth.ts`, `packages/security/src/node.ts`, mobile screens `(auth)/mfa.tsx`, `(auth)/reset-password.tsx`, `security.tsx`, stores `session.ts`, `authFlow.ts`, components `FormMessage`, `TermsCheckbox`, `MethodSwitch`, `SocialButtons`, `scripts/setup-dev-secrets.mjs`, tests. Modified: config env schemas, validation, types, api-client, realtime protocol/server, mobile auth screens and locales, docs.

## 4. Migrations

`20261203000005_auth_and_account_security`: `user_credentials`, `auth_identities`, `user_devices`, `auth_sessions`, `auth_refresh_tokens`, `otp_challenges` (+ `otp_purpose` enum), `mfa_factors`, `mfa_recovery_codes`, `auth_events` (append-only), `account_suspensions`; `users.email_normalized/mfa_enabled/password_changed_at`; deletion request changes. RLS enabled on every new table.

## 5. New dependencies

API: `@node-rs/argon2`, `jose`. Realtime: `jose`. Mobile: `expo-crypto`, `expo-device`, `expo-apple-authentication`. Dev: `pg`/`@types/pg` in api and worker tests. No paid services.

## 6. Commands

```bash
pnpm install && pnpm setup:dev-secrets     # local JWT keys, pepper, sealing key into .env
pnpm docker:up && pnpm build:packages && pnpm db:migrate && pnpm db:seed:dev
pnpm --filter @minglo/api dev & pnpm --filter @minglo/worker dev & pnpm --filter @minglo/realtime dev
pnpm mobile
pnpm check && pnpm test:integration
```

Codes appear in the worker log as `[DEV ONLY — not sent]`. Set `OTP_DEV_ECHO=true` (development only) to also show them in the app.

## 7. Android testing

Same as Phase 1 (development build via `npx expo run:android` or EAS). Point `EXPO_PUBLIC_API_URL` at your PC's LAN IP (or `adb reverse tcp:4000 tcp:4000`) and keep the worker running to see codes. Try: register with email → code from worker log → profile → home; sign out; sign in; Settings → Security → enable authenticator; delete account.

## 8. Test results (real runs, sandbox)

- Unit: ui 8, security 14, database 4, config 6, observability 2, validation 11, api-client 6, api 7, realtime 8, worker 10, mobile 14 — all pass.
- Integration: database + Redis 10, **API auth 13**, worker deletion/cleanup 2 — all pass against real Postgres 16 + PostGIS and Redis 7.
- Lint + typecheck: 53/53 Turbo tasks green; Prettier clean; builds 13/13; Android Hermes bundle export OK; `pnpm audit --prod --audit-level high`: no high/critical (7 moderate, transitive).
- Manual: full API flow via curl and OTP delivery through the worker.
- Bug found by the new tests and fixed: account hard-delete violated a database check; OTP attempts were double-counted; worker misread the outbox envelope.
- Not run: device tests, real Google/Apple tokens, real SMS/email, k6 in Phase 2.

## 9. Credentials needed later (none required to continue)

SMS: Twilio account SID, auth token, sender number (or another provider). Email: Resend API key + verified sending domain. Google: OAuth client IDs (Android with SHA-1, iOS, web). Apple: Developer account, Services ID / bundle ID. CAPTCHA: Cloudflare Turnstile or hCaptcha site + secret key. Production JWT keys, pepper and sealing key must be generated into a secret manager, never committed.

## 10. Security notes

argon2id passwords; hashed refresh tokens with reuse detection; instant revocation via Redis (fails open with a 15-min ceiling); HMAC-hashed OTPs and identifiers; AES-256-GCM sealed TOTP secrets and OTP delivery payloads; no account enumeration on phone login and password reset; no automatic social linking; append-only auth event log; 18+ enforced at three layers.

## 11. Performance notes

Access tokens are verified without a database call (signature + one Redis GET). argon2id costs ~50 ms per hash at the chosen parameters; login is per-IP rate limited so it cannot be used to exhaust CPU. Revocation sweep in realtime uses chunked MGET per heartbeat.

## 12. Cost notes

No new paid services. Later: SMS is the main per-user cost (roughly a few US cents per OTP depending on country); email is cheap or free at low volume; Turnstile is free.

## 13. Git

Branch `phase-2-auth` → pull request into `main`. Commits are authored as "Minglo Dev". No secrets committed (`.env` gitignored; `.env.example` has empty keys).

## 14. Next phase

Phase 3 is not started and waits for owner approval.
