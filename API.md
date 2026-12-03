# API

Base URL (local): `http://localhost:4000`. OpenAPI spec: `docs/openapi.json` (regenerate with `pnpm --filter @minglo/api build && pnpm --filter @minglo/api openapi`). Swagger UI at `/docs` when `ENABLE_API_DOCS=true` and not production.

## Implemented in Phase 1

| Method | Path             | Purpose                                                                                                                                                             |
| ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`        | Liveness. Always 200 while the process runs.                                                                                                                        |
| GET    | `/ready`         | Readiness: checks Postgres and Redis (2 s timeout each). 503 when a dependency is down or the instance is draining. Error details never include connection strings. |
| GET    | `/v1/version`    | Service version, environment, minimum supported app version.                                                                                                        |
| GET    | `/v1/app-config` | Public feature flags and public app settings (Redis-cached 30 s). Used by the app to gate features such as Live.                                                    |

Not implemented yet: authentication, profiles, discovery, matching, messaging, payments. The mobile app shows these screens in dev preview with synthetic data only.

## Conventions

- Errors: `{ "error": { "code": string, "message": string, "requestId": string, "details"?: object } }`.
- Every response carries `x-request-id` (client-supplied value is sanitized, else generated).
- Rate limiting: Redis-backed (`ratelimit:api:*`), `x-ratelimit-*` headers, 429 mapped to `RATE_LIMITED`.
- Versioned under `/v1`. Breaking changes go to `/v2`; the app enforces `MIN_SUPPORTED_APP_VERSION`.
- Pagination: cursor-based (`cursor`, `limit` ≤ 100). Mutations will require `Idempotency-Key` (schema ready in `packages/validation`).

## Realtime protocol (`ws://localhost:4100/ws`)

JSON frames `{ "type": string, "id"?: string, "data"?: unknown }`, max 16 KB. Server sends `welcome` on connect; `ping` → `pong`; other types → `error: NOT_IMPLEMENTED`. Close codes: 1012 restart/drain, 1013 at capacity, 4401 unauthorized, 1009 frame too large.
