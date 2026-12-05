-- Phase 12: advertising and user growth. Referrals with fraud checks, invite
-- links, welcome rewards, announcements and campaigns, push preferences,
-- onboarding analytics and AdMob rewarded-ad verification.
--
-- Rewards here are the existing non-cash reward points (reward_ledger) or
-- consumable Super Like credits. They never become coins or money.

/* -------------------------------- referrals -------------------------------- */

-- One short, shareable code per member, created when they first open "Invite".
CREATE TABLE public.referral_codes (
  user_id     uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[A-Z2-9]{6,12}$'),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- A referred account can be claimed once. Rewards are paid only after the
-- worker qualifies it (account age, verified contact, complete profile, not a
-- duplicate device, referrer caps). Rejections keep the reason for review.
CREATE TABLE public.referrals (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  referrer_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  referred_id      uuid NOT NULL UNIQUE REFERENCES public.users (id) ON DELETE CASCADE,
  code             text NOT NULL,
  source           text NOT NULL DEFAULT 'link' CHECK (source IN ('link', 'qr', 'code')),
  status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'rewarded', 'rejected')),
  reject_reason    text CHECK (reject_reason IS NULL OR reject_reason IN (
                     'same_device', 'same_network', 'referrer_cap', 'account_inactive',
                     'not_qualified_in_time', 'referrer_inactive', 'review')),
  referrer_points  integer NOT NULL DEFAULT 0 CHECK (referrer_points >= 0),
  referred_points  integer NOT NULL DEFAULT 0 CHECK (referred_points >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  CONSTRAINT referrals_not_self CHECK (referrer_id <> referred_id),
  CONSTRAINT referrals_decided CHECK ((status = 'pending') = (decided_at IS NULL)),
  CONSTRAINT referrals_reason CHECK ((status = 'rejected') = (reject_reason IS NOT NULL))
);

CREATE INDEX referrals_referrer_idx ON public.referrals (referrer_id, created_at DESC);
CREATE INDEX referrals_pending_idx ON public.referrals (created_at) WHERE status = 'pending';

-- Welcome reward: once per account.
CREATE TABLE public.welcome_rewards (
  user_id     uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  points      integer NOT NULL CHECK (points >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

/* ------------------------ announcements and campaigns ----------------------- */

-- Feature announcements and promotional campaigns shown in the app. Managed by
-- marketing staff (SQL until the admin dashboard). Text is shown as written,
-- in the language given; `locale` NULL means every language.
CREATE TABLE public.announcements (
  id           uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  kind         text NOT NULL CHECK (kind IN ('feature', 'campaign')),
  title        text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  body         text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 400),
  -- In-app route (e.g. /wallet, /subscription) only; never an external URL.
  action_path  text CHECK (action_path IS NULL OR action_path ~ '^/[a-z0-9/_-]{1,80}$'),
  action_label text CHECK (action_label IS NULL OR char_length(action_label) BETWEEN 1 AND 30),
  audience     text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'free', 'paid', 'new')),
  locale       text CHECK (locale IS NULL OR locale ~ '^[a-z]{2}$'),
  countries    text[] NOT NULL DEFAULT '{}',
  priority     smallint NOT NULL DEFAULT 0,
  starts_at    timestamptz NOT NULL DEFAULT now(),
  ends_at      timestamptz,
  is_active    boolean NOT NULL DEFAULT true,
  created_by   uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcements_window CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT announcements_action CHECK ((action_path IS NULL) = (action_label IS NULL))
);

CREATE INDEX announcements_live_idx ON public.announcements (starts_at, ends_at) WHERE is_active;

CREATE TABLE public.announcement_dismissals (
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  announcement_id  uuid NOT NULL REFERENCES public.announcements (id) ON DELETE CASCADE,
  dismissed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, announcement_id)
);

/* --------------------------- push notification prefs ------------------------ */

-- One row per member; missing row = defaults. Marketing pushes are opt-in.
CREATE TABLE public.notification_preferences (
  user_id      uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  messages     boolean NOT NULL DEFAULT true,
  matches      boolean NOT NULL DEFAULT true,
  calls        boolean NOT NULL DEFAULT true,
  gifts        boolean NOT NULL DEFAULT true,
  social       boolean NOT NULL DEFAULT true,
  live         boolean NOT NULL DEFAULT true,
  rewards      boolean NOT NULL DEFAULT true,
  marketing    boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

/* ---------------------------- onboarding analytics -------------------------- */

-- Product analytics for the onboarding funnel. Only whitelisted event names
-- and a small set of non-personal properties are accepted by the API. Raw IPs,
-- device ids and free text are never stored. Kept for 180 days.
CREATE TABLE public.analytics_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       uuid REFERENCES public.users (id) ON DELETE SET NULL,
  -- Random id the app creates on install so pre-signup steps can be counted.
  anonymous_id  uuid,
  name          text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_.]{2,60}$'),
  properties    jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(properties) <= 1024),
  platform      text CHECK (platform IS NULL OR platform IN ('android', 'ios', 'web')),
  app_version   text CHECK (app_version IS NULL OR char_length(app_version) <= 20),
  occurred_at   timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT analytics_events_who CHECK (user_id IS NOT NULL OR anonymous_id IS NOT NULL)
);

CREATE INDEX analytics_events_name_idx ON public.analytics_events (name, occurred_at DESC);
CREATE INDEX analytics_events_received_idx ON public.analytics_events (received_at);

/* --------------------------------- AdMob ----------------------------------- */

-- Rewarded ads verified by AdMob server-side verification (signed callback).
-- One row per AdMob transaction id, so a replayed callback pays nothing.
CREATE TABLE public.ad_rewards (
  transaction_id  text PRIMARY KEY CHECK (char_length(transaction_id) BETWEEN 4 AND 200),
  user_id         uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  ad_unit         text NOT NULL CHECK (char_length(ad_unit) <= 100),
  reward_kind     text NOT NULL CHECK (reward_kind IN ('super_like', 'none')),
  amount          integer NOT NULL CHECK (amount >= 0),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ad_rewards_user_day_idx ON public.ad_rewards (user_id, created_at DESC);

/* ------------------------------ flags, settings ----------------------------- */

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('growth.referrals', false, 'Referral codes, invite links and QR invites (Phase 12)'),
  ('growth.welcomeReward', false, 'One-time welcome reward points (Phase 12)'),
  ('growth.announcements', false, 'In-app feature announcements and campaigns (Phase 12)'),
  ('analytics.onboarding', false, 'Onboarding funnel analytics (Phase 12)'),
  ('ads.rewarded', false, 'Rewarded video ads (needs ads.enabled, Phase 12)'),
  ('ads.interstitial', false, 'Interstitial ads at natural breaks (needs ads.enabled, Phase 12)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('growth.referral', '{"referrerPoints": 50, "referredPoints": 20, "qualifyAfterHours": 24, "expireAfterDays": 14, "claimWithinDays": 7, "maxPerDay": 5, "maxPerMonth": 30, "requireVerifiedContact": true, "minProfileCompletion": 60}',
   'Referral rewards (non-cash points) and fraud rules', false),
  ('growth.welcomePoints', '25', 'Points for the one-time welcome reward', false),
  ('growth.inviteBaseUrl', '"https://minglo.example/i/"', 'Public invite link base (placeholder until the domain is confirmed)', true),
  ('ads.config', '{"nativeEvery": 8, "interstitialMinSeconds": 240, "interstitialPerSession": 3, "interstitialAfterActions": 12, "rewardedPerDay": 5, "rewardedReward": {"kind": "super_like", "amount": 1}}',
   'AdMob placements, frequency caps and rewarded-ad reward', true),
  ('analytics.retentionDays', '180', 'Days onboarding analytics are kept', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.welcome_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcement_dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_rewards ENABLE ROW LEVEL SECURITY;
