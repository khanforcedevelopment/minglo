# Security

## Secrets

- `.env` and all key material (keystores, `google-services.json`, `GoogleService-Info.plist`, `*.tfstate`) are gitignored. `.env.example` contains only local dev defaults and **empty** provider keys.
- Env is validated at boot with zod; validation errors list variable names only, never values.
- Production secrets will live in the hosting provider's secret manager / EAS secrets (Phase 18). No production credentials exist yet.

## Implemented controls (Phase 1)

- **Age**: 18+ enforced in shared validation, in the API layer (`isAdult`) and by a DB trigger on `users` (defence in depth).
- **Logging**: pino redaction of passwords, tokens, OTP codes, auth headers, cookies, emails/phones in known paths. DB/Redis connection strings are scrubbed from readiness errors.
- **HTTP**: helmet headers, CORS allow-list from env, 1 MB body limit, 30 s connection timeout, Redis-backed rate limiting, sanitized request ids, uniform error bodies (no stack traces).
- **Realtime**: unauthenticated sockets rejected outside dev/test (4401), frame cap 16 KB, backpressure disconnect, connection cap.
- **Database**: RLS enabled everywhere (deny by default), append-only audit and consent tables, partitioned audit log, synthetic-data flag, seed refuses outside dev/test.
- **Location privacy**: helpers to coarsen coordinates and bucket distances so exact location never leaves the server.
- **Admin**: no public signup; Phase 1 UI reachable only when `NODE_ENV !== 'production'` and `ADMIN_DEV_PREVIEW=true`. Admin RBAC + MFA schema is in place; real admin auth is Phase 13. Security headers + `noindex`.
- **Mobile**: preferences persisted in SecureStore; no tokens stored yet (auth is Phase 2). Unimplemented actions are disabled rather than faked.
- **Supply chain**: lockfile committed, `pnpm audit` in CI, Dependabot, restricted `onlyBuiltDependencies`.

## Not yet implemented (tracked)

Authentication/session management, admin authentication + MFA, CSRF for admin mutations, media scanning, abuse detection, device attestation (Play Integrity / App Attest), certificate pinning decision, Sentry/OTel with PII scrubbing, penetration testing. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Reporting

Security issues: email the project owner privately. Do not open public issues for vulnerabilities.
