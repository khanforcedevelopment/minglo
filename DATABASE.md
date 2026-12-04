# Database

PostgreSQL 16 with PostGIS 3.4 (local: `postgis/postgis:16-3.4-alpine`; staging/prod target: Supabase or managed Postgres — not provisioned).

## Migrations

- Location: `database/migrations/YYYYMMDDHHMMSS_name.sql` (Supabase-CLI compatible names).
- Runner: `packages/database` (`pnpm db:migrate`, `pnpm db:status`). Each file runs in a transaction, guarded by advisory lock `727465100` (safe for concurrent deploys), recorded in `schema_migrations` with a sha256 checksum. Editing an applied file fails the run.
- Seeds: `pnpm db:seed:dev` loads `database/seeds/dev/*.sql`; refuses unless `APP_ENV` is `development` or `test`.

| Migration                                    | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261203000001_extensions_and_helpers`      | pgcrypto, citext, pg_trgm, postgis; `uuid_generate_v7()`, `set_updated_at()`, `prevent_mutation()`                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261203000002_core_identity`               | enums; `users` (18+ trigger, `is_synthetic`), `profiles`, `user_preferences`, `user_locations` (geography + GIST), `interests`, `user_interests`, `consent_records` (append-only), `account_deletion_requests`                                                                                                                                                                                                                                                                            |
| `20261203000003_platform_admin_and_outbox`   | `feature_flags`, `app_settings`, admin RBAC (`admin_roles`, `admin_permissions`, `admin_role_permissions`, `admin_users`), `admin_audit_logs` (monthly partitions, append-only), `outbox_events`, `application_releases` (download requires checksum)                                                                                                                                                                                                                                     |
| `20261203000004_reference_data`              | 7 admin roles, 16 permissions, 17 feature flags (all disabled), public app settings, 24 interests                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261203000005_auth_and_account_security`   | `users.email_normalized` (unique), `mfa_enabled`, `password_changed_at`; `user_credentials` (argon2id only), `auth_identities` (Google/Apple), `user_devices`, `auth_sessions`, `auth_refresh_tokens`, `otp_challenges`, `mfa_factors`, `mfa_recovery_codes`, `auth_events` (append-only), `account_suspensions`; one open deletion request per user. Drops `users_contact_required` (Apple accounts may hide their email).                                                               |
| `20261203000006_profiles_media_verification` | `profiles.hobbies`, `profile_updated_at`, `verification_kind`; `moderation_status` enum; `media_uploads`, `profile_photos` (max 9, deferrable position key, per-user hash uniqueness), `profile_videos`, `profile_prompts` (12 seeded) + `profile_prompt_answers` (max 3), `profile_share_links` (one active per user), `verification_requests` (one open per kind), `storage_deletions` queue; `assert_verified_badge` trigger (badge only with an approved request); 3 new flags (off). |

## Conventions

- Primary keys: UUID v7 (time-ordered, index-friendly).
- `created_at`/`updated_at` timestamptz with `set_updated_at` trigger.
- RLS enabled on every table; no policies yet (deny-all for non-owner roles).
- Append-only tables (consent, audit) enforced by trigger, not just convention.
- Exact user locations are stored server-side only; clients receive coarsened coordinates / distance buckets (`packages/security`).
- Large/time-series tables (audit, later messages/events) are partitioned by month.

## Verified behaviour (integration tests)

Idempotent + concurrent migration, under-18 insert rejected, UUID v7 ordering, append-only enforcement, cascade delete, APK checksum constraint, all flags disabled, PostGIS distance (Lahore↔Karachi ≈ 1030 km). Phase 2 adds API-level auth tests against a throwaway database and the account-deletion job (hard delete keeps an anonymised completion record). See [TESTING.md](TESTING.md).
