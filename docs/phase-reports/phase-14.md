# Phase Completion Report — Phase 14: Analytics and experimentation

Status: complete on 2026-12-05 under the owner's standing approval. Experiments are off (`analytics.experiments`).

## 1. Completed features

- **A/B experiments**: weighted variants (2 to 6), a traffic share, and a draft, running, stopped life cycle. A stopped experiment cannot restart, so results stay clean.
- **Stable assignment**: the variant comes from a hash of the experiment and the member, so a member sees the same variant on every device without anything stored.
- **Exposures**: recorded once per member when a screen actually uses the variant; dev accounts and members outside the traffic share are not recorded.
- **Admin console**: Experiments page (create, start, stop, exposures per variant) and Analytics page (onboarding funnel, daily sign-ups and last-seen, day-7 retention). Aggregates only.
- **Mobile**: `useExperiment(key, fallback)` returns the variant and records the exposure.
- **Event pipeline**: the whitelisted onboarding events from Phase 12 plus exposures, stored in Postgres with retention.

## 2. Incomplete / not done

- No conversion goals or significance tests; no screen uses an experiment yet.
- No warehouse or streaming pipeline; feature-usage events are not collected.

## 3. Files

- `database/migrations/20261205000017_experiments.sql`
- `apps/api/src/experiments/` (assignment and module), `apps/api/src/admin/admin-analytics.ts`
- `apps/admin/src/app/(dashboard)/experiments/`, `analytics/`
- `apps/mobile/src/lib/experiments.ts`, `packages/api-client` (`experiments`)
- Tests: `apps/api/test/experiments.test.ts`, `apps/api/test/experiments.integration.test.ts`

## 4. New dependencies

None.

## 5. Test results (real runs, sandbox)

3 unit tests (stable, weighted split within 3 points over 20,000 members, 0 % traffic) and 3 integration tests. Full results in TESTING.md.
