-- Minglo foundation: feature flags, app settings, admin RBAC, audit log, outbox, releases.

CREATE TABLE public.feature_flags (
  key               text PRIMARY KEY CHECK (key ~ '^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$'),
  enabled           boolean NOT NULL DEFAULT false,
  description       text NOT NULL,
  -- Empty array = allowed everywhere (when enabled). Otherwise ISO-3166 alpha-2 codes.
  allowed_countries text[] NOT NULL DEFAULT '{}',
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid
);

CREATE TRIGGER feature_flags_set_updated_at
  BEFORE UPDATE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.app_settings (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$'),
  value        jsonb NOT NULL,
  description  text NOT NULL,
  -- Public settings may be served to the mobile app via /v1/app-config.
  is_public    boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid
);

CREATE TRIGGER app_settings_set_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.admin_roles (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key         text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text NOT NULL
);

CREATE TABLE public.admin_permissions (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key         text NOT NULL UNIQUE CHECK (key ~ '^[a-z_]+:[a-z_]+$'),
  description text NOT NULL
);

CREATE TABLE public.admin_role_permissions (
  role_id       smallint NOT NULL REFERENCES public.admin_roles (id) ON DELETE CASCADE,
  permission_id smallint NOT NULL REFERENCES public.admin_permissions (id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE public.admin_users (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  email         citext NOT NULL UNIQUE,
  display_name  text NOT NULL,
  role_id       smallint NOT NULL REFERENCES public.admin_roles (id),
  -- MFA is mandatory; accounts without enrolled MFA cannot sign in (enforced in Phase 13).
  mfa_enrolled  boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_users_set_updated_at
  BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Append-only audit log, range-partitioned by month for retention and archiving.
CREATE TABLE public.admin_audit_logs (
  id            bigint GENERATED ALWAYS AS IDENTITY,
  admin_user_id uuid,
  action        text NOT NULL,
  target_type   text,
  target_id     text,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_hash       text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE public.admin_audit_logs_default PARTITION OF public.admin_audit_logs DEFAULT;
CREATE TABLE public.admin_audit_logs_2026_12 PARTITION OF public.admin_audit_logs
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE public.admin_audit_logs_2027_01 PARTITION OF public.admin_audit_logs
  FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');

CREATE INDEX admin_audit_logs_admin_idx ON public.admin_audit_logs (admin_user_id, created_at DESC);
CREATE INDEX admin_audit_logs_target_idx ON public.admin_audit_logs (target_type, target_id, created_at DESC);

CREATE TRIGGER admin_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation();

-- Transactional outbox: write domain events in the same transaction as the
-- state change; workers publish them to queues (at-least-once, idempotent consumers).
CREATE TABLE public.outbox_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_type text NOT NULL,
  aggregate_id   text NOT NULL,
  event_type     text NOT NULL,
  payload        jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz,
  attempts       integer NOT NULL DEFAULT 0,
  last_error     text
);

CREATE INDEX outbox_events_unpublished_idx ON public.outbox_events (id) WHERE published_at IS NULL;

CREATE TYPE public.release_platform AS ENUM ('android', 'ios');

CREATE TABLE public.application_releases (
  id             uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  platform       public.release_platform NOT NULL,
  channel        text NOT NULL DEFAULT 'production' CHECK (channel IN ('internal', 'closed', 'open', 'production')),
  version        text NOT NULL CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  build_number   integer NOT NULL CHECK (build_number > 0),
  download_url   text,
  sha256         char(64) CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  file_size_bytes bigint CHECK (file_size_bytes IS NULL OR file_size_bytes > 0),
  release_notes  text,
  is_mandatory   boolean NOT NULL DEFAULT false,
  published_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, version, build_number),
  -- A direct APK download must always ship with its checksum.
  CONSTRAINT releases_download_has_checksum CHECK (download_url IS NULL OR sha256 IS NOT NULL)
);

CREATE INDEX application_releases_latest_idx ON public.application_releases (platform, channel, published_at DESC) WHERE published_at IS NOT NULL;

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_releases ENABLE ROW LEVEL SECURITY;
