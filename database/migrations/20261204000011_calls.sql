-- Phase 8: one-to-one audio and video calls over a managed RTC provider.
-- Media never passes through Minglo servers and calls are never recorded:
-- these tables hold only signalling state, history and usage counters.

CREATE TABLE public.calls (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  conversation_id  uuid NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  caller_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  callee_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('audio', 'video')),
  status           text NOT NULL DEFAULT 'ringing'
                   CHECK (status IN ('ringing', 'accepted', 'declined', 'missed', 'cancelled', 'ended', 'failed')),
  provider         text NOT NULL CHECK (char_length(provider) <= 20),
  -- Random per call; the RTC channel name. Never derived from user ids.
  channel          text NOT NULL UNIQUE CHECK (channel ~ '^[A-Za-z0-9_-]{16,64}$'),
  caller_uid       integer NOT NULL CHECK (caller_uid > 0),
  callee_uid       integer NOT NULL CHECK (callee_uid > 0 AND callee_uid <> caller_uid),
  created_at       timestamptz NOT NULL DEFAULT now(),
  answered_at      timestamptz,
  ended_at         timestamptz,
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  end_reason       text CHECK (end_reason IS NULL OR char_length(end_reason) <= 40),
  -- Worst network quality either side reported (1 excellent … 6 down), for support only.
  worst_quality    smallint CHECK (worst_quality IS NULL OR worst_quality BETWEEN 0 AND 8),
  hidden_by        uuid[] NOT NULL DEFAULT '{}',
  CONSTRAINT calls_two_people CHECK (caller_id <> callee_id),
  CONSTRAINT calls_answer_order CHECK (answered_at IS NULL OR answered_at >= created_at),
  CONSTRAINT calls_end_order CHECK (ended_at IS NULL OR ended_at >= created_at)
);

CREATE INDEX calls_caller_idx ON public.calls (caller_id, created_at DESC, id DESC);
CREATE INDEX calls_callee_idx ON public.calls (callee_id, created_at DESC, id DESC);
CREATE INDEX calls_open_idx ON public.calls (status, created_at) WHERE status IN ('ringing', 'accepted');
-- At most one ringing or live call per person (as caller or callee) is enforced in
-- the service under advisory locks; these indexes make that check cheap.
CREATE INDEX calls_open_caller_idx ON public.calls (caller_id) WHERE status IN ('ringing', 'accepted');
CREATE INDEX calls_open_callee_idx ON public.calls (callee_id) WHERE status IN ('ringing', 'accepted');

-- Provider minutes per day, for monitoring and spending alerts.
CREATE TABLE public.call_usage_daily (
  day              date NOT NULL,
  provider         text NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('audio', 'video')),
  calls            integer NOT NULL DEFAULT 0,
  -- Participant-minutes, the unit RTC providers bill (two people = 2 per minute).
  participant_minutes integer NOT NULL DEFAULT 0,
  failures         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider, kind)
);

-- One alert per threshold per month.
CREATE TABLE public.call_spending_alerts (
  month            date NOT NULL,
  threshold_pct    integer NOT NULL CHECK (threshold_pct BETWEEN 1 AND 1000),
  minutes          integer NOT NULL,
  budget_minutes   integer NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, threshold_pct)
);

ALTER TABLE public.user_reports DROP CONSTRAINT user_reports_context_check;
ALTER TABLE public.user_reports ADD CONSTRAINT user_reports_context_check
  CHECK (context IN ('profile', 'match', 'message', 'live', 'post', 'call'));
ALTER TABLE public.user_reports ADD COLUMN call_id uuid REFERENCES public.calls (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX user_reports_call_once_idx ON public.user_reports (reporter_id, call_id)
  WHERE call_id IS NOT NULL;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('calls.allowedCountries', '[]', 'ISO country codes where calling has passed compliance review. Empty = calling off everywhere', false),
  ('calls.perDay', '30', 'Calls a member can start per day', false),
  ('calls.perHourToSamePerson', '6', 'Calls to the same person per hour', false),
  ('calls.maxMinutes', '120', 'Longest call before it is ended automatically', false),
  ('calls.ringSeconds', '45', 'How long a call rings before it is marked missed', false),
  ('calls.monthlyBudgetMinutes', '0', 'Participant-minutes per month the owner budgets for (0 = no alerts)', false),
  ('calls.alertPercents', '[50, 80, 100]', 'Spending alert thresholds as a percent of the monthly budget', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_usage_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_spending_alerts ENABLE ROW LEVEL SECURITY;
