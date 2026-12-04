-- Phase 10: Minglo memberships (Plus, Gold, VIP) sold through Google Play
-- Billing and Apple In-App Purchase, with RevenueCat as the receipt validator.
-- The app never tells the server what it owns: entitlements only come from
-- verified RevenueCat webhooks or the RevenueCat REST API, admin grants and
-- server-side promo codes. Everything stays off behind `payments.subscriptions`.

-- Store products mapped to a tier and billing period. Prices are never stored
-- as the source of truth: the app shows the localized store price from the SDK.
-- `last_price_usd` is what the latest purchase event reported, for finance.
CREATE TABLE public.membership_products (
  product_id      text PRIMARY KEY CHECK (char_length(product_id) BETWEEN 1 AND 200),
  store           text NOT NULL CHECK (store IN ('app_store', 'play_store', 'any')),
  tier            text NOT NULL CHECK (tier IN ('plus', 'gold', 'vip')),
  period          text NOT NULL CHECK (period IN ('monthly', 'quarterly', 'annual')),
  trial_days      integer NOT NULL DEFAULT 0 CHECK (trial_days BETWEEN 0 AND 31),
  is_active       boolean NOT NULL DEFAULT true,
  sort_order      integer NOT NULL DEFAULT 0,
  last_price_usd  numeric(10, 2) CHECK (last_price_usd IS NULL OR last_price_usd >= 0),
  last_price_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER membership_products_set_updated_at
  BEFORE UPDATE ON public.membership_products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Default product ids. The owner creates the same ids in App Store Connect
-- (`minglo_gold_monthly`) and Google Play (subscription `minglo_gold`, base plan
-- `monthly`, which RevenueCat reports as `minglo_gold:monthly`).
INSERT INTO public.membership_products (product_id, store, tier, period, sort_order)
SELECT 'minglo_' || t.tier || '_' || p.period, 'app_store', t.tier, p.period, t.o * 10 + p.o
  FROM (VALUES ('plus', 1), ('gold', 2), ('vip', 3)) AS t (tier, o)
 CROSS JOIN (VALUES ('monthly', 1), ('quarterly', 2), ('annual', 3)) AS p (period, o)
UNION ALL
SELECT 'minglo_' || t.tier || ':' || p.period, 'play_store', t.tier, p.period, t.o * 10 + p.o
  FROM (VALUES ('plus', 1), ('gold', 2), ('vip', 3)) AS t (tier, o)
 CROSS JOIN (VALUES ('monthly', 1), ('quarterly', 2), ('annual', 3)) AS p (period, o);

-- One row per store subscription (an original transaction), kept current from
-- verified events. `will_renew = false` means cancelled but still paid up.
CREATE TABLE public.store_subscriptions (
  id                       uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id                  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  store                    text NOT NULL CHECK (char_length(store) BETWEEN 1 AND 40),
  environment              text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  product_id               text NOT NULL,
  tier                     text NOT NULL CHECK (tier IN ('plus', 'gold', 'vip')),
  period                   text CHECK (period IS NULL OR period IN ('monthly', 'quarterly', 'annual')),
  original_transaction_id  text NOT NULL CHECK (char_length(original_transaction_id) BETWEEN 1 AND 200),
  latest_transaction_id    text,
  status                   text NOT NULL CHECK (status IN ('active', 'trial', 'billing_issue', 'paused', 'expired', 'refunded')),
  period_type              text,
  will_renew               boolean NOT NULL DEFAULT true,
  purchased_at             timestamptz NOT NULL,
  expires_at               timestamptz,
  grace_ends_at            timestamptz,
  cancelled_at             timestamptz,
  refunded_at              timestamptz,
  last_event_at            timestamptz NOT NULL,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_subscriptions_original UNIQUE (store, original_transaction_id)
);

CREATE INDEX store_subscriptions_user_idx ON public.store_subscriptions (user_id, updated_at DESC);
CREATE INDEX store_subscriptions_expiry_idx ON public.store_subscriptions (expires_at)
  WHERE status IN ('active', 'trial', 'billing_issue');

CREATE TRIGGER store_subscriptions_set_updated_at
  BEFORE UPDATE ON public.store_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Every webhook delivery, keyed by RevenueCat's event id so retries are
-- applied once. Subscriber attributes (which can hold an email) are dropped
-- before the payload is stored.
CREATE TABLE public.billing_events (
  id            text PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 200),
  provider      text NOT NULL DEFAULT 'revenuecat',
  type          text NOT NULL,
  app_user_id   text,
  user_id       uuid REFERENCES public.users (id) ON DELETE SET NULL,
  environment   text,
  store         text,
  product_id    text,
  price_usd     numeric(12, 4),
  event_at      timestamptz,
  payload       jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  outcome       text CHECK (outcome IS NULL OR outcome IN ('applied', 'ignored', 'error')),
  note          text
);

CREATE INDEX billing_events_user_idx ON public.billing_events (user_id, received_at DESC);
CREATE INDEX billing_events_errors_idx ON public.billing_events (received_at) WHERE outcome = 'error';

-- Server-side promotional codes that grant a tier for a number of days.
CREATE TABLE public.membership_offers (
  id                uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  code              text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{4,32}$'),
  tier              text NOT NULL CHECK (tier IN ('plus', 'gold', 'vip')),
  days              integer NOT NULL CHECK (days BETWEEN 1 AND 365),
  max_redemptions   integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redeemed_count    integer NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  new_members_only  boolean NOT NULL DEFAULT false,
  starts_at         timestamptz NOT NULL DEFAULT now(),
  ends_at           timestamptz,
  is_active         boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT membership_offers_window CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT membership_offers_cap CHECK (max_redemptions IS NULL OR redeemed_count <= max_redemptions)
);

ALTER TABLE public.membership_grants
  ADD COLUMN subscription_id uuid UNIQUE REFERENCES public.store_subscriptions (id) ON DELETE CASCADE,
  ADD COLUMN offer_id uuid REFERENCES public.membership_offers (id) ON DELETE SET NULL;

CREATE TABLE public.membership_offer_redemptions (
  offer_id     uuid NOT NULL REFERENCES public.membership_offers (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  grant_id     uuid REFERENCES public.membership_grants (id) ON DELETE SET NULL,
  redeemed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (offer_id, user_id)
);

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('payments.promoCodes', false, 'Server-side membership promo codes (Phase 10)'),
  ('membership.profileCustomization', false, 'VIP profile customization (not built yet)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('billing.acceptSandbox', 'true', 'Grant memberships for store sandbox purchases (testers, app review)', false),
  ('billing.graceHours', '0', 'Extra hours a lapsed subscription keeps its tier when the store gives no grace period', false),
  ('membership.exclusiveFeatures', '{}', 'Extra feature keys and the lowest tier that unlocks each, e.g. {"vipBadge":"vip"}', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.membership_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_offer_redemptions ENABLE ROW LEVEL SECURITY;
