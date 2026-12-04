-- Phase 5: Minglo Discover. Browse people without swiping: follows,
-- favourites, friend requests and friendships, profile visits, message
-- requests (recipient consent before any non-match conversation) and
-- per-user discover settings.

CREATE TABLE public.discover_settings (
  user_id           uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  -- Which Discover audiences this person appears in.
  mode              text NOT NULL DEFAULT 'both' CHECK (mode IN ('dating', 'friendship', 'both')),
  -- Record my visits on other people's visitor lists (off = I don't see visitors either).
  share_visits      boolean NOT NULL DEFAULT true,
  message_requests  text NOT NULL DEFAULT 'everyone' CHECK (message_requests IN ('everyone', 'verified', 'nobody')),
  friend_requests   text NOT NULL DEFAULT 'everyone' CHECK (friend_requests IN ('everyone', 'nobody')),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.user_follows (
  follower_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  followee_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CONSTRAINT user_follows_not_self CHECK (follower_id <> followee_id)
);

CREATE INDEX user_follows_followee_idx ON public.user_follows (followee_id, created_at DESC);
CREATE INDEX user_follows_follower_recent_idx ON public.user_follows (follower_id, created_at DESC);

-- Private bookmarks; the other person is never told.
CREATE TABLE public.user_favourites (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  target_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, target_id),
  CONSTRAINT user_favourites_not_self CHECK (user_id <> target_id)
);

CREATE INDEX user_favourites_recent_idx ON public.user_favourites (user_id, created_at DESC);

CREATE TABLE public.friend_requests (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  sender_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  recipient_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  responded_at  timestamptz,
  CONSTRAINT friend_requests_not_self CHECK (sender_id <> recipient_id)
);

-- At most one open request per pair, whichever direction.
CREATE UNIQUE INDEX friend_requests_open_pair_idx ON public.friend_requests
  (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id)) WHERE status = 'pending';
CREATE INDEX friend_requests_incoming_idx ON public.friend_requests (recipient_id, created_at DESC) WHERE status = 'pending';
CREATE INDEX friend_requests_outgoing_idx ON public.friend_requests (sender_id, created_at DESC);

CREATE TABLE public.friendships (
  user_a      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  user_b      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CONSTRAINT friendships_ordered CHECK (user_a < user_b)
);

CREATE INDEX friendships_user_b_idx ON public.friendships (user_b, created_at DESC);

-- One row per (visitor, visited); repeat visits bump the time and counter.
CREATE TABLE public.profile_visits (
  visitor_id       uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  visited_id       uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  first_visited_at timestamptz NOT NULL DEFAULT now(),
  last_visited_at  timestamptz NOT NULL DEFAULT now(),
  visit_count      integer NOT NULL DEFAULT 1 CHECK (visit_count > 0),
  PRIMARY KEY (visitor_id, visited_id),
  CONSTRAINT profile_visits_not_self CHECK (visitor_id <> visited_id)
);

CREATE INDEX profile_visits_visited_idx ON public.profile_visits (visited_id, last_visited_at DESC);

-- A short first message that the recipient must accept before a non-match
-- conversation can start (conversations arrive in Phase 7).
CREATE TABLE public.message_requests (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  sender_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  recipient_id  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  body          text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  responded_at  timestamptz,
  CONSTRAINT message_requests_not_self CHECK (sender_id <> recipient_id)
);

CREATE UNIQUE INDEX message_requests_open_pair_idx ON public.message_requests
  (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id)) WHERE status IN ('pending', 'accepted');
CREATE INDEX message_requests_incoming_idx ON public.message_requests (recipient_id, created_at DESC) WHERE status = 'pending';
CREATE INDEX message_requests_outgoing_idx ON public.message_requests (sender_id, created_at DESC);

-- Daily counters (UTC day) for Discover actions.
CREATE TABLE public.discover_quotas (
  user_id           uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  day               date NOT NULL,
  message_requests  integer NOT NULL DEFAULT 0 CHECK (message_requests >= 0),
  friend_requests   integer NOT NULL DEFAULT 0 CHECK (friend_requests >= 0),
  PRIMARY KEY (user_id, day)
);

-- Discover sort helpers.
CREATE INDEX users_recent_signup_idx ON public.users (created_at DESC) WHERE status = 'active' AND deleted_at IS NULL;

-- Incognito members are visible only to people they reached out to:
-- liked, followed, befriended or sent a request to.
CREATE FUNCTION public.incognito_allows(owner uuid, viewer uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.swipes s
                  WHERE s.swiper_id = owner AND s.target_id = viewer AND s.action <> 'pass')
      OR EXISTS (SELECT 1 FROM public.user_follows f WHERE f.follower_id = owner AND f.followee_id = viewer)
      OR EXISTS (SELECT 1 FROM public.friendships fr
                  WHERE fr.user_a = LEAST(owner, viewer) AND fr.user_b = GREATEST(owner, viewer))
      OR EXISTS (SELECT 1 FROM public.friend_requests r
                  WHERE r.sender_id = owner AND r.recipient_id = viewer AND r.status = 'pending')
      OR EXISTS (SELECT 1 FROM public.message_requests m
                  WHERE m.sender_id = owner AND m.recipient_id = viewer AND m.status IN ('pending', 'accepted'))
$$;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('discover.friendRequestsPerDay', '30', 'Daily friend requests per member', false),
  ('discover.cacheSeconds', '60', 'How long a Discover result page is cached', false),
  ('discover.newMemberDays', '30', 'How recent a sign-up counts as "new"', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.discover_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discover_quotas ENABLE ROW LEVEL SECURITY;
