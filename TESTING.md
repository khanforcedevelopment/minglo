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
- **Realtime**: welcome, ping/pong, unknown event, oversized frame, auth rejection outside dev, connection cap.
- **Worker**: retry policy, final-failure detection, outbox relay batch.
- **Mobile** (Jest): i18n key parity + placeholder parity across 6 locales, UI component rendering, form schemas.
- **Integration**: see [DATABASE.md](DATABASE.md#verified-behaviour-integration-tests).
- **Load** (k6): `smoke.js` (local), `baseline-api.js` (staging only, requires `BASE_URL`), `realtime-connections.js` (50 sockets).

## Latest results (2026-12-03, sandbox container, real runs)

| Suite                                                                       | Result                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| ui / security / database / api-client / observability / config / validation | 8 / 8 / 4 / 4 / 2 / 5 / 7 passed                                                                  |
| api / realtime / worker                                                     | 7 / 6 / 4 passed                                                                                  |
| mobile (Jest)                                                               | 14 passed                                                                                         |
| integration (Postgres + Redis)                                              | 10 passed                                                                                         |
| lint + typecheck                                                            | 53/53 Turbo tasks green (lint, typecheck, test across all workspaces)                             |
| builds                                                                      | 13/13 (packages, api, realtime, worker, admin, landing); Android Hermes bundle export OK (5.4 MB) |
| k6 smoke                                                                    | 885 req, 0 % failed, p95 5.55 ms                                                                  |
| k6 realtime                                                                 | 300 sessions, 100 % connected, ping RTT p95 2 ms                                                  |

**Not run:** native Android/iOS builds, tests on a physical device, end-to-end UI automation (Maestro/Detox planned once auth exists), staging load tests.
