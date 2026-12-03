-- Phase 3: complete user profiles, media (photos, intro video), profile prompts,
-- share links and verification. Media files live in object storage; only keys
-- are stored here. Exact coordinates stay in user_locations and are never returned.

ALTER TABLE public.profiles
  ADD COLUMN hobbies text[] NOT NULL DEFAULT '{}',
  ADD COLUMN profile_updated_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT profiles_hobbies_bounded CHECK (cardinality(hobbies) <= 10),
  ADD CONSTRAINT profiles_languages_bounded CHECK (cardinality(languages) <= 10);

CREATE TYPE public.moderation_status AS ENUM ('pending', 'approved', 'rejected');

-- Every upload starts here. The client uploads to a short-lived signed URL; the
-- API then validates and processes the object before it becomes a photo/video.
CREATE TABLE public.media_uploads (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id       uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('photo', 'video', 'selfie')),
  content_type  text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'video/mp4', 'video/quicktime')),
  byte_size     integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 52428800),
  object_key    text NOT NULL UNIQUE,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'consumed', 'rejected', 'expired')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz
);

CREATE INDEX media_uploads_user_idx ON public.media_uploads (user_id, created_at DESC);
CREATE INDEX media_uploads_expiry_idx ON public.media_uploads (expires_at) WHERE status = 'pending';

CREATE TABLE public.profile_photos (
  id                 uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id            uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  position           smallint NOT NULL CHECK (position BETWEEN 0 AND 8),
  object_key         text NOT NULL,
  thumb_key          text NOT NULL,
  width              smallint NOT NULL,
  height             smallint NOT NULL,
  content_hash       text NOT NULL,
  moderation_status  public.moderation_status NOT NULL DEFAULT 'pending',
  moderation_reason  text,
  moderated_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- Deferrable so a reorder can swap positions inside one transaction.
  CONSTRAINT profile_photos_user_position_key UNIQUE (user_id, position) DEFERRABLE INITIALLY IMMEDIATE,
  CONSTRAINT profile_photos_user_hash_key UNIQUE (user_id, content_hash)
);

CREATE INDEX profile_photos_moderation_idx ON public.profile_photos (moderation_status, created_at) WHERE moderation_status = 'pending';
-- Cross-account duplicate detection (same image used on several accounts).
CREATE INDEX profile_photos_hash_idx ON public.profile_photos (content_hash);

CREATE TABLE public.profile_videos (
  user_id            uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  object_key         text NOT NULL,
  content_type       text NOT NULL CHECK (content_type IN ('video/mp4', 'video/quicktime')),
  duration_ms        integer NOT NULL CHECK (duration_ms BETWEEN 1000 AND 30000),
  byte_size          integer NOT NULL,
  moderation_status  public.moderation_status NOT NULL DEFAULT 'pending',
  moderation_reason  text,
  moderated_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX profile_videos_moderation_idx ON public.profile_videos (created_at) WHERE moderation_status = 'pending';

-- Prompt catalogue ("My perfect weekend…") and each user's answers (max 3).
CREATE TABLE public.profile_prompts (
  id         smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_]{2,40}$'),
  is_active  boolean NOT NULL DEFAULT true
);

CREATE TABLE public.profile_prompt_answers (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  prompt_id   smallint NOT NULL REFERENCES public.profile_prompts (id),
  position    smallint NOT NULL CHECK (position BETWEEN 0 AND 2),
  answer      text NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 200),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, prompt_id),
  CONSTRAINT profile_prompt_answers_position_key UNIQUE (user_id, position) DEFERRABLE INITIALLY IMMEDIATE
);

INSERT INTO public.profile_prompts (slug) VALUES
  ('perfect_weekend'), ('green_flag'), ('two_truths_one_lie'), ('simple_pleasures'),
  ('best_travel_story'), ('geek_out_on'), ('looking_for'), ('dating_me_is_like'),
  ('unusual_skill'), ('first_date_idea'), ('song_on_repeat'), ('proudest_of');

-- Share links open the app (minglo://) or the download page; they never render a
-- public profile on the web. Revocable.
CREATE TABLE public.profile_share_links (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9_-]{10,32}$'),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

CREATE UNIQUE INDEX profile_share_links_active_key ON public.profile_share_links (user_id) WHERE revoked_at IS NULL;

-- Verification requests. The badge (profiles.is_verified) is only ever set by an
-- approved request; selfies are private evidence and are deleted after review.
CREATE TABLE public.verification_requests (
  id              uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id         uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('selfie', 'identity')),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  -- Random pose the user was asked to copy, so an old photo cannot be reused.
  pose_challenge  text CHECK (pose_challenge IS NULL OR pose_challenge ~ '^[a-z_]{3,40}$'),
  evidence_key    text,
  provider        text NOT NULL DEFAULT 'manual',
  provider_ref    text,
  decision_reason text,
  decided_by      uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz,
  evidence_deleted_at timestamptz,
  CONSTRAINT verification_requests_decided CHECK (status IN ('pending', 'cancelled') OR decided_at IS NOT NULL)
);

CREATE UNIQUE INDEX verification_requests_open_key ON public.verification_requests (user_id, kind) WHERE status = 'pending';
CREATE INDEX verification_requests_queue_idx ON public.verification_requests (created_at) WHERE status = 'pending';

ALTER TABLE public.profiles
  ADD COLUMN verification_kind text CHECK (verification_kind IS NULL OR verification_kind IN ('selfie', 'identity'));

-- Defence in depth: the badge can only be switched on together with a matching
-- approved verification request.
CREATE FUNCTION public.assert_verified_badge() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_verified AND (TG_OP = 'INSERT' OR NOT OLD.is_verified) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.verification_requests
       WHERE user_id = NEW.user_id AND status = 'approved'
    ) THEN
      RAISE EXCEPTION 'verification badge requires an approved verification request'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_verified_badge
  BEFORE INSERT OR UPDATE OF is_verified ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.assert_verified_badge();

-- Objects to remove from storage (account deletion, expired uploads, old
-- verification evidence). Written in the same transaction as the database
-- change, drained by the worker, so files are never orphaned.
CREATE TABLE public.storage_deletions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  object_key  text NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('profile.introVideo', false, 'Intro video upload (Phase 3)'),
  ('verification.selfie', false, 'Selfie verification (Phase 3; manual review until a provider is chosen)'),
  ('verification.identity', false, 'Government ID verification via an external provider (needs provider + legal review)');

ALTER TABLE public.media_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_prompts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_prompt_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_deletions ENABLE ROW LEVEL SECURITY;
