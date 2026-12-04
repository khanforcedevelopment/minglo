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

- **API match integration** (`apps/api/test/match.integration.test.ts`): flag gating, eligibility and two-way preference filtering, one match from two likes including a concurrent race, outbox event, unmatch, configurable daily limits, super-like card and who-liked-you by tier, cursor pagination without duplicates, advanced filters, rewind, boost, blocks and reports.

- **API discover integration** (`apps/api/test/discover.integration.test.ts`): flag gating, nearby distance order and privacy rules (hidden, blocked, incognito, no photo, friends-only mode), cache with fresh block checks, needs-location, pagination without duplicates, country/age/online/new filters, cursor tampering, shared-interest ranking, search, visitors (privacy, free vs paid), follows, favourites, friend requests (auto-accept, cool-down, policy), block cleanup, message requests (consent, contact-info filter, settings, configurable daily limit).

- **API social integration** (`apps/api/test/social.integration.test.ts`): flag gating; visibility for public, followers, friends, private and blocked; hybrid home feed (fan-out, read-time merge) and communities incl. not-a-member; reactions, comments and replies, hashtags, mentions, shares, saves, edit, delete, contact-info rejection; photo post pending until approved; trending and reporting threshold; rewards flags, check-in, points and opt-in rankings.

## Latest results (2026-12-04, Phase 6, sandbox container, real runs)

| Suite                                                                       | Result                                                           |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| ui / security / database / api-client / observability / config / validation | 8 / 16 / 4 / 7 / 2 / 6 / 19 passed                               |
| api / realtime / worker (unit)                                              | 7 / 8 / 12 passed (worker integration tests skipped in unit run) |
| mobile (Jest)                                                               | 26 passed (incl. post card, feed cache helpers)                  |
| integration: database + Redis                                               | 10 passed                                                        |
| integration: API (real Postgres + Redis)                                    | 44 passed (13 auth, 7 profiles, 10 match, 7 discover, 7 social)  |
| integration: worker                                                         | 7 passed (incl. fan-out, feed trim, post media approval)         |
| format + lint + typecheck + test                                            | all Turbo tasks green; Prettier clean                            |
| builds                                                                      | 13/13; Android Hermes bundle export OK                           |
| `pnpm audit --prod --audit-level high`                                      | no high/critical (7 moderate, transitive)                        |

The profiles integration suite covers: editing and completion %, contact-info rejection, photo upload through a signed URL with crop and EXIF/GPS removal, visibility only after approval, tampered signed URLs, wrong type / oversized / non-image uploads, the 9-photo limit, reorder and delete, duplicate photos, privacy (pause, incognito, hidden distance, bucketed distance, hidden online status), share links and revoke, the verification badge (trigger refuses a badge without an approved request; selfie challenge, submission and decision), intro video duration and metadata stripping.

**Not run:** native Android/iOS builds, tests on a physical device (camera, picker, location), the S3 driver against a real bucket, real moderation or ID providers, end-to-end UI automation, staging load tests.
