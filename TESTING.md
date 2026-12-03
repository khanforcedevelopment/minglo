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

## Latest results (2026-12-03, Phase 3, sandbox container, real runs)

| Suite                                                                          | Result                                                                  |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| ui / security / database / api-client / observability / config / validation    | 8 / 16 / 4 / 6 / 2 / 6 / 11 passed                                      |
| api / realtime / worker (unit)                                                 | 7 / 8 / 12 passed (worker: 3 integration tests skipped in the unit run) |
| mobile (Jest)                                                                  | 17 passed (incl. profile view and photo grid)                           |
| integration: database + Redis                                                  | 10 passed                                                               |
| integration: API auth + profiles (real Postgres + Redis, local storage driver) | 20 passed (13 auth, 7 profiles)                                         |
| integration: worker deletion, cleanup, media + storage deletion                | 3 passed                                                                |
| lint + typecheck + test                                                        | 53/53 Turbo tasks green; Prettier clean                                 |
| builds                                                                         | 13/13; Android Hermes bundle export OK                                  |
| `pnpm audit --prod --audit-level high`                                         | no high/critical (7 moderate, transitive) after upgrading sharp         |

The profiles integration suite covers: editing and completion %, contact-info rejection, photo upload through a signed URL with crop and EXIF/GPS removal, visibility only after approval, tampered signed URLs, wrong type / oversized / non-image uploads, the 9-photo limit, reorder and delete, duplicate photos, privacy (pause, incognito, hidden distance, bucketed distance, hidden online status), share links and revoke, the verification badge (trigger refuses a badge without an approved request; selfie challenge, submission and decision), intro video duration and metadata stripping.

**Not run:** native Android/iOS builds, tests on a physical device (camera, picker, location), the S3 driver against a real bucket, real moderation or ID providers, end-to-end UI automation, staging load tests.
