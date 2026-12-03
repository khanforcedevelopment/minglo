-- Phase 2: authentication, sessions, devices, OTP, MFA, login events, suspensions.
-- Secrets are never stored in plaintext: passwords use argon2id, tokens/codes are
-- stored as SHA-256/HMAC hashes, TOTP secrets are AES-256-GCM sealed by the API.

-- Normalised email (lower-case, provider-specific aliases removed) blocks trivial
-- duplicate accounts such as j.o.h.n+1@gmail.com vs john@gmail.com.
ALTER TABLE public.users
  ADD COLUMN email_normalized citext,
  ADD COLUMN mfa_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN password_changed_at timestamptz;

-- Social-only accounts (e.g. Apple with hidden email) have neither email nor phone;
-- the application guarantees every user has at least one login method instead.
ALTER TABLE public.users DROP CONSTRAINT users_contact_required;

CREATE UNIQUE INDEX users_email_normalized_key ON public.users (email_normalized) WHERE email_normalized IS NOT NULL;

CREATE TABLE public.user_credentials (
  user_id        uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  password_hash  text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER user_credentials_set_updated_at
  BEFORE UPDATE ON public.user_credentials
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Federated identities (Google, Apple). One provider subject maps to exactly one user.
CREATE TABLE public.auth_identities (
  id                uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id           uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  provider          text NOT NULL CHECK (provider IN ('google', 'apple')),
  provider_subject  text NOT NULL CHECK (char_length(provider_subject) BETWEEN 1 AND 255),
  email             citext,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_used_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_identities_provider_subject_key UNIQUE (provider, provider_subject),
  CONSTRAINT auth_identities_user_provider_key UNIQUE (user_id, provider)
);

-- App installations. installation_hash is an HMAC of the app-generated install id.
CREATE TABLE public.user_devices (
  id                 uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id            uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  installation_hash  text NOT NULL,
  platform           text NOT NULL CHECK (platform IN ('android', 'ios', 'web', 'unknown')),
  model              text CHECK (model IS NULL OR char_length(model) <= 80),
  os_version         text CHECK (os_version IS NULL OR char_length(os_version) <= 40),
  app_version        text CHECK (app_version IS NULL OR char_length(app_version) <= 40),
  last_ip_hash       text,
  last_country       char(2),
  first_seen_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_devices_user_installation_key UNIQUE (user_id, installation_hash)
);

-- Used for duplicate-account / registration abuse checks (accounts per installation).
CREATE INDEX user_devices_installation_idx ON public.user_devices (installation_hash, first_seen_at DESC);

CREATE TABLE public.auth_sessions (
  id              uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id         uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  device_id       uuid REFERENCES public.user_devices (id) ON DELETE SET NULL,
  auth_method     text NOT NULL CHECK (auth_method IN ('password', 'otp', 'google', 'apple', 'register', 'password_reset')),
  mfa_verified    boolean NOT NULL DEFAULT false,
  ip_hash         text,
  country         char(2),
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_used_at    timestamptz NOT NULL DEFAULT now(),
  -- Absolute lifetime; refresh cannot extend beyond this.
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  revoke_reason   text CHECK (revoke_reason IS NULL OR revoke_reason IN (
                    'logout', 'user_revoked', 'password_changed', 'refresh_reuse', 'suspended',
                    'deleted', 'mfa_changed', 'expired', 'admin'))
);

CREATE INDEX auth_sessions_user_active_idx ON public.auth_sessions (user_id, last_used_at DESC) WHERE revoked_at IS NULL;

-- Rotating refresh tokens. Each refresh consumes one row and creates its successor.
-- Presenting an already-used token revokes the whole session (reuse detection).
CREATE TABLE public.auth_refresh_tokens (
  id           uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  session_id   uuid NOT NULL REFERENCES public.auth_sessions (id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz
);

CREATE INDEX auth_refresh_tokens_session_idx ON public.auth_refresh_tokens (session_id, created_at DESC);

CREATE TYPE public.otp_purpose AS ENUM (
  'register', 'login', 'step_up', 'password_reset', 'verify_email', 'verify_phone', 'account_deletion'
);

CREATE TABLE public.otp_challenges (
  id                uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id           uuid REFERENCES public.users (id) ON DELETE CASCADE,
  purpose           public.otp_purpose NOT NULL,
  channel           text NOT NULL CHECK (channel IN ('email', 'sms')),
  -- HMAC of the destination; the destination itself only travels sealed in the outbox.
  destination_hash  text NOT NULL,
  -- Pending contact change (verify_email / verify_phone) is kept sealed until confirmed.
  pending_value_sealed text,
  code_hash         text NOT NULL,
  attempts          smallint NOT NULL DEFAULT 0,
  max_attempts      smallint NOT NULL DEFAULT 5,
  sends             smallint NOT NULL DEFAULT 1,
  context           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_sent_at      timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  consumed_at       timestamptz,
  CONSTRAINT otp_attempts_bounded CHECK (attempts <= max_attempts)
);

CREATE INDEX otp_challenges_destination_idx ON public.otp_challenges (destination_hash, created_at DESC);
CREATE INDEX otp_challenges_expiry_idx ON public.otp_challenges (expires_at) WHERE consumed_at IS NULL;

CREATE TABLE public.mfa_factors (
  user_id        uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  factor_type    text NOT NULL DEFAULT 'totp' CHECK (factor_type = 'totp'),
  secret_sealed  text NOT NULL,
  enabled_at     timestamptz,
  last_used_step bigint,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.mfa_recovery_codes (
  id         uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  code_hash  text NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mfa_recovery_codes_user_code_key UNIQUE (user_id, code_hash)
);

-- Security event log. Append-only; identifiers are hashed.
CREATE TABLE public.auth_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  event_type       text NOT NULL CHECK (event_type IN (
                     'register', 'login_success', 'login_failure', 'login_locked', 'otp_sent', 'otp_failed',
                     'mfa_challenge', 'mfa_enabled', 'mfa_disabled', 'refresh_reuse', 'logout',
                     'session_revoked', 'password_changed', 'password_reset', 'suspicious_login',
                     'social_login', 'contact_changed', 'deletion_requested', 'deletion_cancelled',
                     'registration_blocked', 'suspended', 'unsuspended')),
  identifier_hash  text,
  ip_hash          text,
  country          char(2),
  device_id        uuid,
  risk_score       smallint CHECK (risk_score IS NULL OR risk_score BETWEEN 0 AND 100),
  detail           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX auth_events_user_idx ON public.auth_events (user_id, created_at DESC);
CREATE INDEX auth_events_type_idx ON public.auth_events (event_type, created_at DESC);

CREATE TRIGGER auth_events_append_only
  BEFORE UPDATE OR DELETE ON public.auth_events
  FOR EACH ROW WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.prevent_mutation();

CREATE TABLE public.account_suspensions (
  id             uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('suspension', 'ban')),
  reason_code    text NOT NULL CHECK (char_length(reason_code) BETWEEN 2 AND 60),
  note           text CHECK (note IS NULL OR char_length(note) <= 2000),
  starts_at      timestamptz NOT NULL DEFAULT now(),
  ends_at        timestamptz,
  created_by     uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  lifted_at      timestamptz,
  lifted_by      uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_suspensions_ban_permanent CHECK (kind = 'suspension' OR ends_at IS NULL),
  CONSTRAINT account_suspensions_window CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX account_suspensions_active_idx ON public.account_suspensions (user_id) WHERE lifted_at IS NULL;

ALTER TABLE public.account_deletion_requests
  ADD COLUMN cancelled_at timestamptz;

-- Completed requests outlive the user row (user_id becomes NULL on hard delete)
-- and are kept as proof that the deletion happened.
ALTER TABLE public.account_deletion_requests
  DROP CONSTRAINT deletion_requests_identity,
  ADD CONSTRAINT deletion_requests_identity
    CHECK (user_id IS NOT NULL OR contact_email IS NOT NULL OR status = 'completed');

-- One open deletion request per user.
CREATE UNIQUE INDEX account_deletion_requests_open_key
  ON public.account_deletion_requests (user_id)
  WHERE user_id IS NOT NULL AND status IN ('pending', 'verified', 'scheduled');

ALTER TABLE public.user_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mfa_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_suspensions ENABLE ROW LEVEL SECURITY;
