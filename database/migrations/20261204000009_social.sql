-- Phase 6: social networking. Posts (text, photo, short video, shares),
-- reactions, comments, hashtags, mentions, saved posts, interest communities,
-- a fan-out home feed, post reports, and optional rewards (check-ins,
-- achievements, opt-in popularity) behind feature flags.

CREATE TYPE public.post_visibility AS ENUM ('public', 'followers', 'friends', 'private');
CREATE TYPE public.reaction_kind AS ENUM ('like', 'love', 'haha', 'wow', 'sad', 'celebrate');

-- Interest-based communities, one per interest (seeded below). Names are
-- translated in the apps from the interest slug.
CREATE TABLE public.communities (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_]{2,40}$'),
  interest_id   smallint REFERENCES public.interests (id) ON DELETE SET NULL,
  member_count  integer NOT NULL DEFAULT 0 CHECK (member_count >= 0),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.community_members (
  community_id  uuid NOT NULL REFERENCES public.communities (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  joined_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id)
);

CREATE INDEX community_members_user_idx ON public.community_members (user_id, joined_at DESC);

CREATE TABLE public.posts (
  id                 uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  author_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('text', 'photo', 'video', 'share')),
  body               text CHECK (body IS NULL OR char_length(body) <= 2000),
  visibility         public.post_visibility NOT NULL DEFAULT 'public',
  community_id       uuid REFERENCES public.communities (id) ON DELETE SET NULL,
  shared_post_id     uuid REFERENCES public.posts (id) ON DELETE SET NULL,
  -- Approved posts are visible; media posts wait until every item is approved.
  moderation_status  public.moderation_status NOT NULL DEFAULT 'approved',
  report_count       integer NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  reaction_count     integer NOT NULL DEFAULT 0 CHECK (reaction_count >= 0),
  comment_count      integer NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  share_count        integer NOT NULL DEFAULT 0 CHECK (share_count >= 0),
  created_at         timestamptz NOT NULL DEFAULT now(),
  edited_at          timestamptz,
  deleted_at         timestamptz,
  CONSTRAINT posts_has_content CHECK (kind <> 'text' OR char_length(coalesce(body, '')) > 0),
  CONSTRAINT posts_share_target CHECK (kind = 'share' OR shared_post_id IS NULL)
);

CREATE INDEX posts_author_idx ON public.posts (author_id, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX posts_community_idx ON public.posts (community_id, id DESC) WHERE deleted_at IS NULL AND community_id IS NOT NULL;
CREATE INDEX posts_recent_public_idx ON public.posts (id DESC)
  WHERE deleted_at IS NULL AND visibility = 'public' AND moderation_status = 'approved';
CREATE INDEX posts_review_idx ON public.posts (created_at) WHERE moderation_status = 'pending' AND deleted_at IS NULL;

CREATE TABLE public.post_media (
  id                 uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  post_id            uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('photo', 'video')),
  position           smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  object_key         text NOT NULL,
  thumb_key          text,
  content_type       text NOT NULL,
  width              integer,
  height             integer,
  duration_ms        integer CHECK (duration_ms IS NULL OR duration_ms BETWEEN 1000 AND 60000),
  moderation_status  public.moderation_status NOT NULL DEFAULT 'pending',
  moderation_reason  text,
  moderated_at       timestamptz,
  UNIQUE (post_id, position)
);

CREATE INDEX post_media_review_idx ON public.post_media (id) WHERE moderation_status = 'pending';

CREATE TABLE public.post_reactions (
  post_id     uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  reaction    public.reaction_kind NOT NULL DEFAULT 'like',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX post_reactions_user_idx ON public.post_reactions (user_id, created_at DESC);

CREATE TABLE public.post_comments (
  id          uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  post_id     uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  parent_id   uuid REFERENCES public.post_comments (id) ON DELETE CASCADE,
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE INDEX post_comments_post_idx ON public.post_comments (post_id, id) WHERE deleted_at IS NULL;

CREATE TABLE public.hashtags (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tag         text NOT NULL UNIQUE CHECK (tag ~ '^[a-z0-9_]{1,50}$'),
  post_count  integer NOT NULL DEFAULT 0 CHECK (post_count >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.post_hashtags (
  post_id     uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  hashtag_id  bigint NOT NULL REFERENCES public.hashtags (id) ON DELETE CASCADE,
  PRIMARY KEY (hashtag_id, post_id)
);

CREATE INDEX post_hashtags_post_idx ON public.post_hashtags (post_id);

CREATE TABLE public.post_mentions (
  post_id   uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX post_mentions_user_idx ON public.post_mentions (user_id);

CREATE TABLE public.saved_posts (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  post_id     uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX saved_posts_recent_idx ON public.saved_posts (user_id, created_at DESC);

-- Home feed inbox (fan-out on write by the worker for most authors; very
-- popular authors are merged at read time instead).
CREATE TABLE public.feed_items (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  post_id     uuid NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX feed_items_author_idx ON public.feed_items (author_id, user_id);

-- Authors too popular to fan out; their posts are pulled into followers'
-- feeds at read time. Maintained by the worker.
CREATE TABLE public.feed_pull_authors (
  author_id   uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  marked_at   timestamptz NOT NULL DEFAULT now()
);

-- Reports can point at a post.
ALTER TABLE public.user_reports ADD COLUMN post_id uuid REFERENCES public.posts (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX user_reports_post_once_idx ON public.user_reports (reporter_id, post_id) WHERE post_id IS NOT NULL;

/* ----------------------------- optional rewards ----------------------------- */

CREATE TABLE public.social_settings (
  user_id           uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  -- Popularity rankings are opt-in.
  show_in_rankings  boolean NOT NULL DEFAULT false,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.daily_check_ins (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  day         date NOT NULL,
  streak      integer NOT NULL CHECK (streak >= 1),
  points      integer NOT NULL CHECK (points >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

-- Non-cash collectible points. They cannot be bought, sold, withdrawn or
-- converted to coins or money.
CREATE TABLE public.reward_ledger (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  points      integer NOT NULL,
  reason      text NOT NULL CHECK (reason ~ '^[a-z0-9_.]{2,60}$'),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX reward_ledger_user_idx ON public.reward_ledger (user_id, created_at DESC);

CREATE TABLE public.achievements (
  slug        text PRIMARY KEY CHECK (slug ~ '^[a-z0-9_]{2,40}$'),
  points      integer NOT NULL DEFAULT 0 CHECK (points >= 0),
  sort_order  smallint NOT NULL DEFAULT 0
);

CREATE TABLE public.user_achievements (
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  slug         text NOT NULL REFERENCES public.achievements (slug) ON DELETE CASCADE,
  awarded_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, slug)
);

INSERT INTO public.achievements (slug, points, sort_order) VALUES
  ('first_post', 10, 1),
  ('first_comment', 5, 2),
  ('ten_reactions', 10, 3),
  ('streak_7', 20, 4),
  ('streak_30', 50, 5),
  ('community_joiner', 5, 6),
  ('verified_member', 20, 7)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.communities (slug, interest_id)
SELECT i.slug, i.id FROM public.interests i WHERE i.is_active
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('social.achievements', false, 'Achievement badges and collectible points (optional, Phase 6)'),
  ('social.rankings', false, 'Opt-in popularity rankings (optional, Phase 6)'),
  ('social.miniGames', false, 'Social mini-games (optional, not built yet)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('social.fanoutMaxFollowers', '5000', 'Authors with more followers are merged into feeds at read time', false),
  ('social.postsPerHour', '20', 'Posts a member can create per hour', false),
  ('social.autoHideReports', '5', 'Distinct reports that send a post back to review', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hashtags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_hashtags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_pull_authors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_check_ins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_achievements ENABLE ROW LEVEL SECURITY;
