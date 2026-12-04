-- Phase 7: real-time private messaging.
--
-- Conversations are one-to-one and keyed by the ordered pair of members.
-- Messages are the durable record (Redis pub/sub only notifies online
-- devices) and are range-partitioned by month so old months can be archived
-- or detached without touching hot data. Each conversation numbers its
-- messages with a gap-free `seq`, which clients use as a sync cursor.

-- Voice notes: AAC in an MP4 container (.m4a), the format both platforms record.
ALTER TABLE public.media_uploads DROP CONSTRAINT media_uploads_kind_check;
ALTER TABLE public.media_uploads ADD CONSTRAINT media_uploads_kind_check
  CHECK (kind IN ('photo', 'video', 'selfie', 'voice'));
ALTER TABLE public.media_uploads DROP CONSTRAINT media_uploads_content_type_check;
ALTER TABLE public.media_uploads ADD CONSTRAINT media_uploads_content_type_check
  CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'video/mp4', 'video/quicktime', 'audio/mp4'));

CREATE TABLE public.conversations (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_a           uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  user_b           uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  origin           text NOT NULL CHECK (origin IN ('match', 'request', 'friend')),
  last_seq         bigint NOT NULL DEFAULT 0,
  last_message_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversations_ordered_pair CHECK (user_a < user_b),
  CONSTRAINT conversations_pair_key UNIQUE (user_a, user_b)
);

CREATE INDEX conversations_user_b_idx ON public.conversations (user_b);

-- Per-member state: read/delivery cursors, unread counter, archive, mute and
-- "delete for me" (messages up to cleared_seq are hidden for this member).
CREATE TABLE public.conversation_members (
  conversation_id     uuid NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  peer_id             uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  last_read_seq       bigint NOT NULL DEFAULT 0,
  last_delivered_seq  bigint NOT NULL DEFAULT 0,
  cleared_seq         bigint NOT NULL DEFAULT 0,
  unread_count        integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  archived            boolean NOT NULL DEFAULT false,
  muted_until         timestamptz,
  hidden              boolean NOT NULL DEFAULT false,
  last_message_at     timestamptz,
  PRIMARY KEY (conversation_id, user_id)
);

-- The inbox: newest activity first, keyset on (last_message_at, conversation_id).
CREATE INDEX conversation_members_inbox_idx ON public.conversation_members
  (user_id, archived, last_message_at DESC, conversation_id DESC) WHERE NOT hidden;

CREATE TABLE public.messages (
  id               uuid NOT NULL DEFAULT public.uuid_generate_v7(),
  conversation_id  uuid NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  seq              bigint NOT NULL,
  sender_id        uuid REFERENCES public.users (id) ON DELETE SET NULL,
  kind             text NOT NULL CHECK (kind IN ('text', 'sticker', 'photo', 'video', 'voice', 'system')),
  body             text CHECK (body IS NULL OR char_length(body) <= 4000),
  sticker          text CHECK (sticker IS NULL OR sticker ~ '^[a-z0-9_]{1,40}$'),
  reply_to_id      uuid,
  media_key        text,
  media_width      integer,
  media_height     integer,
  media_duration_ms integer CHECK (media_duration_ms IS NULL OR media_duration_ms BETWEEN 300 AND 120000),
  moderation_status public.moderation_status NOT NULL DEFAULT 'approved',
  created_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  PRIMARY KEY (id, created_at),
  CONSTRAINT messages_has_content CHECK (
    deleted_at IS NOT NULL
    OR (kind = 'text' AND body IS NOT NULL)
    OR (kind = 'sticker' AND sticker IS NOT NULL)
    OR (kind IN ('photo', 'video', 'voice') AND media_key IS NOT NULL)
    OR kind = 'system')
) PARTITION BY RANGE (created_at);

CREATE INDEX messages_conversation_seq_idx ON public.messages (conversation_id, seq);
CREATE INDEX messages_id_idx ON public.messages (id);
CREATE INDEX messages_body_trgm_idx ON public.messages USING gin (body gin_trgm_ops)
  WHERE deleted_at IS NULL AND body IS NOT NULL;
CREATE INDEX messages_pending_media_idx ON public.messages (created_at) WHERE moderation_status = 'pending';

CREATE TABLE public.messages_default PARTITION OF public.messages DEFAULT;

-- Creates monthly partitions from `from_month` for `months` months. Safe to
-- call repeatedly; the worker runs it daily so the next months always exist.
CREATE OR REPLACE FUNCTION public.ensure_monthly_partitions(parent text, from_month date, months integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  created integer := 0;
  start_at date;
  part text;
BEGIN
  IF parent NOT IN ('messages', 'admin_audit_logs') THEN
    RAISE EXCEPTION 'unsupported table %', parent;
  END IF;
  FOR i IN 0 .. months - 1 LOOP
    start_at := (date_trunc('month', from_month) + make_interval(months => i))::date;
    part := format('%s_%s', parent, to_char(start_at, 'YYYY_MM'));
    IF to_regclass('public.' || part) IS NULL THEN
      EXECUTE format(
        'CREATE TABLE public.%I PARTITION OF public.%I FOR VALUES FROM (%L) TO (%L)',
        part, parent, start_at, (start_at + interval '1 month')::date);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', part);
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END;
$$;

SELECT public.ensure_monthly_partitions('messages', '2026-12-01', 4);
SELECT public.ensure_monthly_partitions('admin_audit_logs', '2027-02-01', 2);

-- Client-generated idempotency keys: a retried send returns the first message.
CREATE TABLE public.message_send_keys (
  sender_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  client_id        uuid NOT NULL,
  message_id       uuid NOT NULL,
  conversation_id  uuid NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sender_id, client_id)
);

CREATE INDEX message_send_keys_created_idx ON public.message_send_keys (created_at);

CREATE TABLE public.message_reactions (
  message_id       uuid NOT NULL,
  conversation_id  uuid NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  emoji            text NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 16),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX message_reactions_conversation_idx ON public.message_reactions (conversation_id);

-- Messaging privacy: read receipts are reciprocal (off = you neither send nor see them).
CREATE TABLE public.messaging_settings (
  user_id        uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  read_receipts  boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Push notification tokens (Expo push tokens). Never logged.
CREATE TABLE public.push_tokens (
  token       text PRIMARY KEY CHECK (char_length(token) BETWEEN 10 AND 300),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  platform    text NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX push_tokens_user_idx ON public.push_tokens (user_id);

-- Reports can point at a message; a copy of the text is kept as evidence for moderators.
ALTER TABLE public.user_reports
  ADD COLUMN message_id uuid,
  ADD COLUMN evidence text CHECK (evidence IS NULL OR char_length(evidence) <= 4000);
CREATE UNIQUE INDEX user_reports_message_once_idx ON public.user_reports (reporter_id, message_id)
  WHERE message_id IS NOT NULL;

ALTER TABLE public.message_requests ADD COLUMN conversation_id uuid
  REFERENCES public.conversations (id) ON DELETE SET NULL;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('messaging.perMinute', '30', 'Messages a member can send per minute', false),
  ('messaging.perDay', '2000', 'Messages a member can send per day', false),
  ('messaging.duplicateLimit', '5', 'Identical messages to different people per hour before they are refused', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages_default ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_send_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messaging_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;
