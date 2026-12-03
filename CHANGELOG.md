# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/).

## [0.1.0] — 2026-12-03 — Phase 1: Foundation (pending owner approval)

### Added

- pnpm + Turborepo monorepo, strict TypeScript, ESLint 9, Prettier, husky + lint-staged, GitHub Actions CI, Dependabot.
- Shared packages: types, config, validation, security, api-client, observability, database, ui (design tokens).
- NestJS/Fastify API with health, readiness, version, app-config endpoints, rate limiting, redaction, Swagger.
- WebSocket realtime gateway skeleton with presence, heartbeat, backpressure and drain.
- BullMQ worker with transactional outbox relay and dead-letter queue.
- PostgreSQL/PostGIS migrations (identity, admin RBAC, audit, outbox, flags, releases) with custom migrator; dev-only synthetic seed.
- Expo mobile app: animated splash, onboarding, auth screens (dev preview), 3-step profile setup, Match/Discover/Live/Messages/Profile tabs, settings, notifications, subscription and wallet previews; 6 languages incl. RTL Arabic/Urdu; light/dark themes.
- Private admin dashboard shell (dev-preview gated) and static landing site with download, legal drafts, delete-account and support pages.
- Integration tests (Postgres/PostGIS/Redis) and k6 load-test scenarios.
- Project documentation set.
