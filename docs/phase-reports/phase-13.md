# Phase Completion Report — Phase 13: Admin dashboard

Status: complete on 2026-12-05 under the owner's standing approval. The console works locally; it has not been deployed anywhere.

## 1. Completed features

- **Admin sign-in**: email and password (argon2id), then a mandatory authenticator app code (TOTP). First sign-in enrols the app; nobody can use the console without it. Lockout after 5 wrong attempts for 15 minutes. Sessions end after 30 idle minutes or 12 hours.
- **No signup**: the first Super Admin comes from `pnpm --filter @minglo/worker admin:create`; later admins are created in the console with a one-time password.
- **Roles and permissions**: the seven roles from Phase 1 (Super Admin, Administrator, Moderator, Customer Support, Finance Manager, Marketing Manager, Read-only Analyst). The API checks one permission per route; the console only shows what a role can use.
- **Overview**: registered, new and active members, active memberships, open reports, restricted accounts (dev data left out).
- **Users**: search by id, email or name; details with verification and suspension history; suspend for N days, ban (needs ban permission), restore. Members are signed out everywhere at once.
- **Moderation**: live streams now (flagged first) with an emergency stop, pending photos (with duplicate-photo warning), verification selfies next to the profile photo, held-back posts, member reports.
- **Finance**: coin purchases, store-reported coin revenue, refunds, gifts, frozen wallets, open fraud flags (resolve), audited coin adjustments that never take a balance below zero.
- **Marketing**: publish and stop announcements and campaigns (in-app screens only), referral results for 30 days.
- **Configuration**: all feature flags with on and off; settings shown read-only.
- **Admins**: create, disable, enable, reset an authenticator; nobody can disable themselves.
- **Audit log**: every action and every view of member details, with who, what and when.

## 2. Incomplete / not done

- Not deployed. It must run on a private network or behind an IP allow-list.
- Not in the console yet: message reports with context, appeals, intro video and post media review, editing settings, membership grants, charts over time.
- No job cleans expired admin sessions yet; no second-admin approval for dangerous actions; no hardware security keys.

## 3. Files

- Database: `database/migrations/20261205000016_admin_auth.sql`.
- API: `apps/api/src/admin/` (auth service and guard, members, staff, finance, content, marketing).
- Worker: `apps/worker/src/create-admin.ts`.
- Console: `apps/admin/src/lib/session.ts`, `src/app/login/`, `src/app/(dashboard)/` pages, `src/components/Sidebar.tsx`, `src/proxy.ts`.
- Tests: `apps/api/test/admin.integration.test.ts`.

## 4. Migrations

`20261205000016_admin_auth` (applied locally and in every integration test database). RLS on.

## 5. New dependencies

`@node-rs/argon2` added to the worker (same version the API already used).

## 6. Commands

- First admin: `pnpm --filter @minglo/worker admin:create you@example.com super_admin "Your name"` (prints a one-time password).
- Console: `pnpm --filter @minglo/admin dev` and open http://localhost:3001.

## 7. Test results (real runs, sandbox)

12 admin integration tests (sign-in and TOTP, enrolment, lockout, member tokens refused, roles, members and suspensions, reports, config flags, admins, finance, content queues, live stop, announcements). One local Playwright run of the console sign-in and pages. Full suite results are in TESTING.md.
