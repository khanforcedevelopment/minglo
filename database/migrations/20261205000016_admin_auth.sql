-- Phase 13: admin dashboard authentication. Admins are separate from app
-- members: their own password (argon2id), mandatory TOTP, short server-side
-- sessions and lockout after failed attempts. Accounts are created only by a
-- super admin or the `admin:create` worker command; there is no signup.

ALTER TABLE public.admin_users
  ADD COLUMN password_hash     text,
  ADD COLUMN totp_secret_sealed text,
  ADD COLUMN totp_last_step    bigint,
  ADD COLUMN failed_logins     smallint NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  ADD COLUMN locked_until      timestamptz,
  ADD COLUMN password_changed_at timestamptz,
  ADD COLUMN created_by        uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  -- An enrolled account must hold a TOTP secret.
  ADD CONSTRAINT admin_users_mfa_secret CHECK (NOT mfa_enrolled OR totp_secret_sealed IS NOT NULL);

-- Opaque session tokens; only a SHA-256 of the token is stored. A session is
-- `pending_mfa` after the password step and becomes `active` after TOTP.
CREATE TABLE public.admin_sessions (
  id             uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  admin_user_id  uuid NOT NULL REFERENCES public.admin_users (id) ON DELETE CASCADE,
  token_hash     text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  stage          text NOT NULL CHECK (stage IN ('pending_mfa', 'enroll_mfa', 'active')),
  ip_hash        text,
  user_agent     text CHECK (user_agent IS NULL OR char_length(user_agent) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz
);

CREATE INDEX admin_sessions_admin_idx ON public.admin_sessions (admin_user_id, created_at DESC);
CREATE INDEX admin_sessions_expiry_idx ON public.admin_sessions (expires_at) WHERE revoked_at IS NULL;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('admin.security', '{"sessionIdleMinutes": 30, "sessionMaxHours": 12, "pendingMinutes": 10, "maxFailedLogins": 5, "lockMinutes": 15}',
   'Admin dashboard session lifetime and lockout rules', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
