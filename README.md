# Minglo

**Meet. Match. Mingle.** Native social discovery, dating and live-interaction app for Android and iOS, with a private admin dashboard and a minimal download landing page.

> Status: **Phase 1 — Foundation** (awaiting owner approval). No production infrastructure has been deployed. See [PROGRESS.md](PROGRESS.md) and [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Repository layout

| Path                | What it is                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `apps/mobile`       | Expo (SDK 58) React Native app — the only user-facing product                                           |
| `apps/admin`        | Private Next.js admin dashboard (dev-preview gated, no public signup)                                   |
| `apps/landing`      | Static Next.js download/legal site (no dating features, no PWA)                                         |
| `apps/api`          | NestJS 11 + Fastify REST API                                                                            |
| `apps/realtime`     | WebSocket gateway (Fastify + ws), Redis presence                                                        |
| `apps/worker`       | BullMQ workers, transactional outbox relay, dead-letter queue                                           |
| `packages/*`        | Shared TS: `types`, `config`, `validation`, `security`, `api-client`, `observability`, `database`, `ui` |
| `database/`         | SQL migrations (Supabase-compatible names) and dev-only synthetic seeds                                 |
| `infrastructure/`   | Docker Compose, service Dockerfile, Terraform scaffold (no resources)                                   |
| `tests/integration` | Real Postgres/PostGIS + Redis integration tests                                                         |
| `tests/load`        | k6 load-test scenarios                                                                                  |
| `docs/`             | Generated OpenAPI spec                                                                                  |

## Quick start (local development)

Requirements: Node >= 22.12, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env            # local-only values, never commit .env
pnpm setup:dev-secrets          # local auth keys (JWT, pepper, sealing key) into .env
pnpm docker:up                  # Postgres 16 + PostGIS, Redis 7
pnpm build:packages
pnpm db:migrate
pnpm db:seed:dev                # synthetic, clearly labelled dev users (refuses outside dev/test)

pnpm --filter @minglo/api dev        # http://localhost:4000  (Swagger: /docs)
pnpm --filter @minglo/realtime dev   # ws://localhost:4100/ws
pnpm --filter @minglo/worker dev     # health: http://localhost:4200/health
pnpm --filter @minglo/worker admin:create you@example.com super_admin "Your name"   # first admin, prints a one-time password
pnpm --filter @minglo/admin dev   # http://localhost:3001 (password + authenticator app)
pnpm --filter @minglo/landing dev    # http://localhost:3002
pnpm mobile                          # Expo dev server
```

Quality gate: `pnpm check` (format, lint, typecheck, unit tests). Integration tests: `pnpm test:integration` (needs Docker services).

## Android device testing

See [DEPLOYMENT.md](DEPLOYMENT.md#android-device-testing). Short version: the app uses native modules (Reanimated 4, Gesture Handler 3) so use a **development build** (`npx expo run:android` with Android Studio, or `eas build --profile development --platform android`), not Expo Go. Point `EXPO_PUBLIC_API_URL` at your computer's LAN IP or use `adb reverse tcp:4000 tcp:4000`.

## Documentation

[PROJECT_PLAN](PROJECT_PLAN.md) · [ARCHITECTURE](ARCHITECTURE.md) · [DATABASE](DATABASE.md) · [API](API.md) · [SECURITY](SECURITY.md) · [SCALABILITY](SCALABILITY.md) · [COST_ESTIMATION](COST_ESTIMATION.md) · [TESTING](TESTING.md) · [DEPLOYMENT](DEPLOYMENT.md) · [CHANGELOG](CHANGELOG.md) · [KNOWN_ISSUES](KNOWN_ISSUES.md) · [CLAUDE.md](CLAUDE.md)
