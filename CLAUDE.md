# CLAUDE.md — working rules for AI contributors

## Non-negotiables

- Work phase by phase. **Stop after each phase and wait for owner approval.** Do not start the next phase early.
- Never commit secrets, keystores, service-account files or real credentials. `.env` is gitignored; only `.env.example` (empty provider keys) is committed.
- Never fabricate test results or integrations. If something was not run, say so in PROGRESS.md / the phase report.
- Do not purchase services or deploy production infrastructure.
- No public dating website and no PWA. The landing site is download + legal + support only.
- No competitor logos, assets, designs or code. All visuals are original.
- Synthetic data is dev-only, labelled `(Dev)`, uses `@minglo.invalid` emails and `is_synthetic = true`. Never show synthetic data in production builds.
- Features that are not implemented must be visibly disabled, not faked.

## After every session

- Run `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` (and `pnpm test:integration` when DB code changed).
- Update `PROGRESS.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`.

## Conventions

- pnpm workspaces with `node-linker=hoisted` (React Native needs it). TypeScript strict + `noUncheckedIndexedAccess`.
- Packages build with tsup (ESM + CJS). Run `pnpm build:packages` after changing a package.
- API: NestJS 11 on Fastify, swc builder. Do **not** use `import type` for DI-injected classes (lint rule disabled in `apps/api`).
- DB: raw SQL migrations in `database/migrations/YYYYMMDDHHMMSS_name.sql`; never edit an applied migration (checksums are verified). Every new table enables RLS.
- Mobile: expo-router (`src/app`), JS tabs from `expo-router/js-tabs`, Reanimated 4 (`sv.set()` not `sv.value =`), Gesture Handler v3 hook API. All user strings go through i18n — keep `en/ar/ur/es/fr/pt` key parity (test enforces it).
- Use `EXPO_OFFLINE=1 npx expo install <pkg>` in this sandbox (docs.expo.dev is blocked).
- Feature flags live in `feature_flags` and default to **off**.
