/**
 * Phase 1 access gate. There is NO admin authentication yet, so the dashboard
 * preview is only served on a developer machine with an explicit opt-in flag.
 * Phase 2/13 replace this with server-side sessions, RBAC and mandatory MFA.
 */
export function isDevPreviewAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.ADMIN_DEV_PREVIEW === 'true';
}
