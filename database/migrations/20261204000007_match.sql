-- Phase 4: Minglo Match. Swipes, mutual matches, blocks, reports, boosts,
-- membership grants (entitlements), daily quotas and saved discovery filters.
-- Matches are only ever created from two real likes inside one transaction.

CREATE TYPE public.swipe_action AS ENUM ('pass', 'like', 'super_like');

CREATE TABLE public.swipes (
  swiper_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  target_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  action      public.swipe_action NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (swiper_id, target_id),
  CONSTRAINT swipes_not_self CHECK (swiper_id <> target_id)
);

-- "Who liked me" and the reverse-like lookup when a like comes in.
CREATE INDEX swipes_target_likes_idx ON public.swipes (target_id, created_at DESC) WHERE action <> 'pass';
-- Rewind: the swiper's most recent swipe.
CREATE INDEX swipes_swiper_recent_idx ON public.swipes (swiper_id, created_at DESC);

-- One row per pair, stored with user_a < user_b so a pair can never match twice.
CREATE TABLE public.matches (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_a        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  user_b        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  unmatched_at  timestamptz,
  unmatched_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  CONSTRAINT matches_ordered CHECK (user_a < user_b),
  CONSTRAINT matches_pair_key UNIQUE (user_a, user_b)
);

CREATE INDEX matches_user_a_idx ON public.matches (user_a, created_at DESC) WHERE unmatched_at IS NULL;
CREATE INDEX matches_user_b_idx ON public.matches (user_b, created_at DESC) WHERE unmatched_at IS NULL;

CREATE TABLE public.user_blocks (
  blocker_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  blocked_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);

CREATE INDEX user_blocks_blocked_idx ON public.user_blocks (blocked_id, blocker_id);

CREATE TYPE public.report_reason AS ENUM (
  'fake_profile', 'inappropriate_content', 'harassment', 'spam_scam', 'underage', 'hate', 'offline_behaviour', 'other'
);

-- Reviewed by moderators (admin queue in Phase 13). Kept when the reporter
-- deletes their account so the evidence trail survives.
CREATE TABLE public.user_reports (
  id           uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  reporter_id  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reported_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  reason       public.report_reason NOT NULL,
  details      text CHECK (details IS NULL OR char_length(details) <= 1000),
  context      text NOT NULL DEFAULT 'profile' CHECK (context IN ('profile', 'match', 'message', 'live', 'post')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'actioned', 'dismissed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz
);

CREATE INDEX user_reports_queue_idx ON public.user_reports (created_at) WHERE status IN ('open', 'reviewing');
CREATE INDEX user_reports_reported_idx ON public.user_reports (reported_id, created_at DESC);

CREATE TABLE public.profile_boosts (
  id          uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  starts_at   timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz NOT NULL,
  source      text NOT NULL DEFAULT 'membership' CHECK (source IN ('membership', 'purchase', 'promo')),
  CONSTRAINT profile_boosts_window CHECK (ends_at > starts_at)
);

CREATE INDEX profile_boosts_user_idx ON public.profile_boosts (user_id, starts_at DESC);
CREATE INDEX profile_boosts_active_idx ON public.profile_boosts (ends_at);

-- Membership entitlements. Filled by billing (Phase 10) or by an admin/promo
-- grant; no row means Minglo Free.
CREATE TABLE public.membership_grants (
  id          uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  tier        text NOT NULL CHECK (tier IN ('plus', 'gold', 'vip')),
  source      text NOT NULL CHECK (source IN ('purchase', 'admin', 'promo')),
  starts_at   timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT membership_grants_window CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX membership_grants_user_idx ON public.membership_grants (user_id, starts_at DESC);

-- Daily counters (UTC day), incremented in the same transaction as the swipe.
CREATE TABLE public.swipe_quotas (
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  day          date NOT NULL,
  likes        integer NOT NULL DEFAULT 0 CHECK (likes >= 0),
  super_likes  integer NOT NULL DEFAULT 0 CHECK (super_likes >= 0),
  rewinds      integer NOT NULL DEFAULT 0 CHECK (rewinds >= 0),
  PRIMARY KEY (user_id, day)
);

-- Saved discovery filters (age, gender and distance live in user_preferences).
CREATE TABLE public.match_filters (
  user_id             uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  country_codes       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(country_codes) <= 20),
  city                text CHECK (city IS NULL OR char_length(city) <= 80),
  online_only         boolean NOT NULL DEFAULT false,
  recently_active     boolean NOT NULL DEFAULT false,
  verified_only       boolean NOT NULL DEFAULT false,
  languages           text[] NOT NULL DEFAULT '{}' CHECK (cardinality(languages) <= 10),
  interests           text[] NOT NULL DEFAULT '{}' CHECK (cardinality(interests) <= 10),
  relationship_goals  public.relationship_goal[] NOT NULL DEFAULT '{}',
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Candidate selection helpers.
CREATE INDEX profiles_goal_idx ON public.profiles (relationship_goal) WHERE is_paused = false;
CREATE INDEX profiles_languages_idx ON public.profiles USING gin (languages);
CREATE INDEX profiles_verified_idx ON public.profiles (user_id) WHERE is_verified AND is_paused = false;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('match.boostMinutes', '30', 'Length of a profile boost in minutes', false),
  ('match.passResurfaceDays', '30', 'Days before a passed profile can be shown again', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.swipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_boosts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.swipe_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_filters ENABLE ROW LEVEL SECURITY;
