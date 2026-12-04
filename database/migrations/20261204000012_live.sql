-- Phase 9: Minglo Live. Video goes device -> RTC provider -> viewers (the
-- provider's edge network); Minglo only stores stream state, comments,
-- moderation and usage. Streams are never recorded.

CREATE TABLE public.live_streams (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  host_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  title            text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  country_code     char(2),
  status           text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended', 'terminated')),
  provider         text NOT NULL CHECK (char_length(provider) <= 20),
  -- Random per stream; the RTC channel name.
  channel          text NOT NULL UNIQUE CHECK (channel ~ '^[A-Za-z0-9_-]{16,64}$'),
  host_uid         integer NOT NULL CHECK (host_uid > 0),
  started_at       timestamptz NOT NULL DEFAULT now(),
  -- Last time the host's app confirmed it is still broadcasting.
  host_seen_at     timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  end_reason       text CHECK (end_reason IS NULL OR char_length(end_reason) <= 40),
  viewer_count     integer NOT NULL DEFAULT 0 CHECK (viewer_count >= 0),
  peak_viewers     integer NOT NULL DEFAULT 0 CHECK (peak_viewers >= 0),
  total_viewers    integer NOT NULL DEFAULT 0 CHECK (total_viewers >= 0),
  like_count       bigint NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  comment_count    integer NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  -- Set when reports pass the escalation threshold; moderators review it first.
  flagged_at       timestamptz,
  -- Moderator (admin account) who ended the stream in an emergency.
  terminated_by    uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  comments_enabled boolean NOT NULL DEFAULT true,
  CONSTRAINT live_end_order CHECK (ended_at IS NULL OR ended_at >= started_at),
  CONSTRAINT live_closed_has_time CHECK ((status = 'live') = (ended_at IS NULL))
);
-- One live stream per host at a time.
CREATE UNIQUE INDEX live_streams_one_per_host_idx ON public.live_streams (host_id) WHERE status = 'live';
CREATE INDEX live_streams_live_idx ON public.live_streams (viewer_count DESC, id DESC) WHERE status = 'live';
CREATE INDEX live_streams_live_country_idx ON public.live_streams (country_code, viewer_count DESC, id DESC)
  WHERE status = 'live';
CREATE INDEX live_streams_live_new_idx ON public.live_streams (started_at DESC, id DESC) WHERE status = 'live';
CREATE INDEX live_streams_host_idx ON public.live_streams (host_id, started_at DESC);

-- Everyone who joined a stream. Viewers are tracked in Redis while watching;
-- this row records role, moderation state and the RTC uid.
CREATE TABLE public.live_participants (
  stream_id        uuid NOT NULL REFERENCES public.live_streams (id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role             text NOT NULL DEFAULT 'viewer' CHECK (role IN ('host', 'guest', 'viewer')),
  uid              integer NOT NULL CHECK (uid > 0),
  joined_at        timestamptz NOT NULL DEFAULT now(),
  last_joined_at   timestamptz NOT NULL DEFAULT now(),
  -- Host or moderator stopped this person commenting.
  muted            boolean NOT NULL DEFAULT false,
  -- Host or moderator removed this person; they cannot rejoin this stream.
  removed          boolean NOT NULL DEFAULT false,
  PRIMARY KEY (stream_id, user_id),
  UNIQUE (stream_id, uid)
);
CREATE INDEX live_participants_guests_idx ON public.live_participants (stream_id) WHERE role = 'guest';

CREATE TABLE public.live_guest_requests (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  stream_id        uuid NOT NULL REFERENCES public.live_streams (id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'ended')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz
);
-- One open request (or guest seat) per person per stream.
CREATE UNIQUE INDEX live_guest_requests_open_idx ON public.live_guest_requests (stream_id, user_id)
  WHERE status IN ('pending', 'accepted');
CREATE INDEX live_guest_requests_stream_idx ON public.live_guest_requests (stream_id, created_at)
  WHERE status = 'pending';

CREATE TABLE public.live_comments (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  stream_id        uuid NOT NULL REFERENCES public.live_streams (id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  body             text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 200),
  hidden           boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX live_comments_stream_idx ON public.live_comments (stream_id, created_at DESC, id DESC);
CREATE INDEX live_comments_created_idx ON public.live_comments (created_at);

-- Every moderation step on a stream (host or moderator), for review and appeals.
CREATE TABLE public.live_moderation_actions (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  stream_id        uuid NOT NULL REFERENCES public.live_streams (id) ON DELETE CASCADE,
  -- The host (app user) or the moderator (admin account); system actions have neither.
  actor_id         uuid REFERENCES public.users (id) ON DELETE SET NULL,
  admin_id         uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  actor_role       text NOT NULL CHECK (actor_role IN ('host', 'moderator', 'system')),
  action           text NOT NULL CHECK (action IN
                     ('mute', 'unmute', 'remove', 'remove_guest', 'hide_comment',
                      'comments_off', 'comments_on', 'escalate', 'terminate')),
  target_user_id   uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reason           text CHECK (reason IS NULL OR char_length(reason) <= 500),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX live_moderation_actions_stream_idx ON public.live_moderation_actions (stream_id, created_at);

-- Provider minutes per day (host + guests publish, viewers subscribe).
CREATE TABLE public.live_usage_daily (
  day                 date NOT NULL,
  provider            text NOT NULL,
  streams             integer NOT NULL DEFAULT 0,
  broadcaster_minutes integer NOT NULL DEFAULT 0,
  viewer_minutes      integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider)
);

CREATE TABLE public.live_spending_alerts (
  month            date NOT NULL,
  threshold_pct    integer NOT NULL CHECK (threshold_pct BETWEEN 1 AND 1000),
  minutes          integer NOT NULL,
  budget_minutes   integer NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, threshold_pct)
);

-- Reports on a stream reuse member reports (context 'live' already exists).
ALTER TABLE public.user_reports
  ADD COLUMN live_stream_id uuid REFERENCES public.live_streams (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX user_reports_live_once_idx ON public.user_reports (reporter_id, live_stream_id)
  WHERE live_stream_id IS NOT NULL;

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('live.challenges', false, 'Live challenges (optional, not built yet)'),
  ('live.topSupporters', false, 'Top supporters list (optional, needs gifts from Phase 11)'),
  ('live.rankings', false, 'Live host rankings (optional, not built yet)'),
  ('live.achievements', false, 'Host achievements (optional, not built yet)'),
  ('live.multiHost', false, 'Multi-host rooms (optional, not built yet)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('live.allowedCountries', '[]', 'ISO country codes where live streaming passed safety, moderation and compliance review. Empty = off everywhere', false),
  ('live.hostRequiresVerification', 'true', 'Only verified members can go live', false),
  ('live.hostMinAccountDays', '7', 'Account age in days before someone can go live', false),
  ('live.maxGuests', '3', 'Guests on screen with the host at once', false),
  ('live.maxMinutes', '240', 'Longest stream before it is ended automatically', false),
  ('live.maxConcurrentStreams', '50', 'Streams that can be live at once (capacity and cost limit)', false),
  ('live.commentsPerMinute', '10', 'Comments one viewer can post per minute in a stream', false),
  ('live.reportsToEscalate', '3', 'Distinct reports before a stream is flagged for moderators', false),
  ('live.monthlyBudgetMinutes', '0', 'Provider minutes per month the owner budgets for (0 = no alerts or stop)', false),
  ('live.alertPercents', '[50, 80, 100]', 'Spending alert thresholds as a percent of the monthly budget', false),
  ('live.stopAtBudget', 'true', 'When the monthly budget is used up, no new streams can start', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.live_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_guest_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_moderation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_usage_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_spending_alerts ENABLE ROW LEVEL SECURITY;
