# Testing

## Commands

| Command                                                                                                                | What runs                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                                                                                                           | Prettier check, ESLint, TypeScript, unit tests (all workspaces)                                                                                               |
| `pnpm test`                                                                                                            | Unit tests via Turbo (vitest; Jest for mobile)                                                                                                                |
| `pnpm test:integration`                                                                                                | Real Postgres/PostGIS + Redis tests. Needs `pnpm docker:up` and env loaded (`set -a; . ./.env; set +a`). Skipped automatically when `DATABASE_URL` is absent. |
| `pnpm --filter @minglo/mobile test`                                                                                    | Jest (jest-expo) component, i18n and form tests                                                                                                               |
| `docker run --rm -i --network host -e BASE_URL=http://localhost:4000 grafana/k6 run - < tests/load/scenarios/smoke.js` | k6 smoke test (local)                                                                                                                                         |

## Suites

- **Packages** (vitest): ui (contrast/tokens), security (age, redaction, masking, location coarsening), config (env schemas, flags), validation (forms, 18+), api-client, observability, database (migration loading/checksums).
- **API** (vitest + Fastify inject, fake pool/Redis): health, readiness incl. DB-down 503 without secret leakage, version, app-config, request ids, error shape.
- **API auth integration** (`apps/api/test/auth.integration.test.ts`, `pnpm --filter @minglo/api test:integration`): the full app against a throwaway database and Redis DB 14. Codes are read by unsealing the outbox payload, exactly as the worker does.
- **Realtime**: auth handshake (valid, invalid, missing within deadline, revoked session), ping/pong, unknown event, oversized frame, connection cap.
- **Worker**: retry policy, final-failure detection, outbox relay batch, OTP delivery handler (sealed payload bound to challenge id), provider selection and HTTP error mapping; integration: account deletion and auth cleanup jobs.
- **Mobile** (Jest): i18n key parity + placeholder parity across 6 locales, UI component rendering, form schemas.
- **Integration**: see [DATABASE.md](DATABASE.md#verified-behaviour-integration-tests).
- **Load** (k6): `smoke.js` (local), `baseline-api.js` (staging only, requires `BASE_URL`), `realtime-connections.js` (50 sockets).

## Latest results (2026-12-03, Phase 2, sandbox container, real runs)

| Suite                                                                       | Result                                                                                         |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| ui / security / database / api-client / observability / config / validation | 8 / 14 / 4 / 6 / 2 / 6 / 11 passed                                                             |
| api / realtime / worker (unit)                                              | 7 / 8 / 10 passed                                                                              |
| mobile (Jest)                                                               | 14 passed                                                                                      |
| integration: database + Redis                                               | 10 passed                                                                                      |
| integration: API auth (real Postgres + Redis)                               | 13 passed                                                                                      |
| integration: worker deletion + cleanup jobs                                 | 2 passed                                                                                       |
| lint + typecheck                                                            | 53/53 Turbo tasks green (lint, typecheck, test across all workspaces)                          |
| builds                                                                      | 13/13 (packages, api, realtime, worker, admin, landing); Android Hermes bundle export OK       |
| manual API run (curl)                                                       | register, wrong code, verify, refresh rotation + reuse, MFA, recovery code, under-18 rejection |
| manual worker run                                                           | OTP delivered through the dev console provider                                                 |

The API auth integration suite covers: email registration + consent records + single-use codes, under-18 / disposable email / Gmail alias duplicates, device account cap, refresh rotation and reuse detection, logout, lockout after repeated failures, suspicious sign-in step-up, TOTP MFA with replay protection and recovery codes, password reset signing out every device, suspension blocking sign-in and revoking sessions, session listing and revoke-others, deletion scheduling and cancel, Google sign-in (registration, repeat sign-in, no auto-linking, forged token) with a local JWKS.

**Not run:** native Android/iOS builds, tests on a physical device, real Google/Apple tokens (no client IDs configured), real SMS/email delivery (no provider keys), end-to-end UI automation, staging load tests. k6 was not re-run in Phase 2 (`realtime-connections.js` now needs `ACCESS_TOKEN`).
