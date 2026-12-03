-- Minglo foundation: users, profiles, preferences, locations, interests, consent.

CREATE TYPE public.account_status AS ENUM ('pending_verification', 'active', 'suspended', 'banned', 'deleted');
CREATE TYPE public.gender AS ENUM ('woman', 'man', 'non_binary', 'other', 'prefer_not_to_say');
CREATE TYPE public.interested_in AS ENUM ('women', 'men', 'everyone');
CREATE TYPE public.relationship_goal AS ENUM ('long_term', 'short_term', 'friendship', 'figuring_out', 'networking');

CREATE TABLE public.users (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  -- Supabase Auth user id. Not a hard FK so the schema also runs on plain PostgreSQL.
  auth_user_id     uuid UNIQUE,
  email            citext UNIQUE,
  phone_e164       text UNIQUE CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  date_of_birth    date NOT NULL,
  status           public.account_status NOT NULL DEFAULT 'pending_verification',
  -- Synthetic accounts exist only in development/test environments and are excluded from analytics.
  is_synthetic     boolean NOT NULL DEFAULT false,
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  last_active_at   timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT users_contact_required CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL OR auth_user_id IS NOT NULL)
);

COMMENT ON COLUMN public.users.is_synthetic IS 'TRUE only for clearly labelled synthetic dev/test accounts. Must never be TRUE in production.';

-- Strict 18+ rule enforced in the database as a last line of defence.
CREATE OR REPLACE FUNCTION public.enforce_minimum_age()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.date_of_birth > (current_date - interval '18 years')::date THEN
    RAISE EXCEPTION 'Users must be at least 18 years old' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER users_enforce_minimum_age
  BEFORE INSERT OR UPDATE OF date_of_birth ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.enforce_minimum_age();

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX users_status_active_idx ON public.users (last_active_at DESC) WHERE status = 'active' AND deleted_at IS NULL;

CREATE TABLE public.profiles (
  user_id            uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  display_name       text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 40),
  gender             public.gender NOT NULL,
  pronouns           text CHECK (pronouns IS NULL OR char_length(pronouns) <= 30),
  bio                text CHECK (bio IS NULL OR char_length(bio) <= 500),
  country_code       char(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  city               text CHECK (city IS NULL OR char_length(city) <= 80),
  relationship_goal  public.relationship_goal,
  occupation         text CHECK (occupation IS NULL OR char_length(occupation) <= 80),
  education          text CHECK (education IS NULL OR char_length(education) <= 80),
  height_cm          smallint CHECK (height_cm IS NULL OR height_cm BETWEEN 90 AND 250),
  languages          text[] NOT NULL DEFAULT '{}',
  -- Only set by the verification workflow after a successful check (Phase 3).
  is_verified        boolean NOT NULL DEFAULT false,
  verified_at        timestamptz,
  completion_percent smallint NOT NULL DEFAULT 0 CHECK (completion_percent BETWEEN 0 AND 100),
  is_paused          boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_verified_consistency CHECK (is_verified = false OR verified_at IS NOT NULL)
);

CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX profiles_country_city_idx ON public.profiles (country_code, city) WHERE is_paused = false;
CREATE INDEX profiles_display_name_trgm_idx ON public.profiles USING gin (display_name gin_trgm_ops);

CREATE TABLE public.user_preferences (
  user_id              uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  interested_in        public.interested_in NOT NULL DEFAULT 'everyone',
  age_min              smallint NOT NULL DEFAULT 18 CHECK (age_min >= 18),
  age_max              smallint NOT NULL DEFAULT 99 CHECK (age_max <= 120),
  max_distance_km      smallint NOT NULL DEFAULT 80 CHECK (max_distance_km BETWEEN 1 AND 20000),
  show_in_discovery    boolean NOT NULL DEFAULT true,
  hide_distance        boolean NOT NULL DEFAULT false,
  hide_online_status   boolean NOT NULL DEFAULT false,
  incognito            boolean NOT NULL DEFAULT false,
  locale               text NOT NULL DEFAULT 'en' CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  theme                text NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_preferences_age_range CHECK (age_min <= age_max)
);

CREATE TRIGGER user_preferences_set_updated_at
  BEFORE UPDATE ON public.user_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Exact location is stored server-side for matching only and NEVER returned to clients.
-- Clients only ever receive bucketed distances (see @minglo/security bucketDistanceKm).
CREATE TABLE public.user_locations (
  user_id        uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  location       geography(Point, 4326) NOT NULL,
  country_code   char(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  city           text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_locations_geo_idx ON public.user_locations USING gist (location);
CREATE INDEX user_locations_country_idx ON public.user_locations (country_code);

CREATE TABLE public.interests (
  id        smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug      text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_]{2,40}$'),
  category  text NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE public.user_interests (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  interest_id smallint NOT NULL REFERENCES public.interests (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, interest_id)
);

CREATE INDEX user_interests_interest_idx ON public.user_interests (interest_id, user_id);

-- Append-only consent log (terms, privacy policy, marketing, ads, location).
CREATE TABLE public.consent_records (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  consent_type     text NOT NULL CHECK (consent_type IN ('terms', 'privacy', 'marketing', 'ads_personalization', 'location', 'age_confirmation')),
  document_version text NOT NULL,
  granted          boolean NOT NULL,
  -- Salted hash only; raw IPs are not stored.
  ip_hash          text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX consent_records_user_idx ON public.consent_records (user_id, consent_type, created_at DESC);

CREATE TRIGGER consent_records_append_only
  BEFORE UPDATE OR DELETE ON public.consent_records
  FOR EACH ROW WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.prevent_mutation();

CREATE TABLE public.account_deletion_requests (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id       uuid REFERENCES public.users (id) ON DELETE SET NULL,
  -- For requests submitted from the public web form before identity is confirmed.
  contact_email citext,
  source        text NOT NULL CHECK (source IN ('app', 'web', 'support')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'scheduled', 'completed', 'cancelled')),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  scheduled_for timestamptz,
  completed_at  timestamptz,
  CONSTRAINT deletion_requests_identity CHECK (user_id IS NOT NULL OR contact_email IS NOT NULL)
);

CREATE INDEX account_deletion_requests_status_idx ON public.account_deletion_requests (status, scheduled_for);

-- Defence in depth for Supabase: with RLS enabled and no policies, the
-- anon/authenticated roles cannot read these tables via the Data API.
-- The backend connects as the table owner / service role.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_interests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;
