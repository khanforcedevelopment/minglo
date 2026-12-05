-- Phase 11: Minglo Coins and virtual gifts. Coins are bought in the app stores
-- (consumable products validated by RevenueCat) and spent on gifts, boosts and
-- Super Likes. Balances only change through `apply_coin_delta`, which writes
-- an append-only ledger row in the same transaction. Coins cannot be
-- transferred between members or redeemed for cash; creator earnings stay off.

CREATE TABLE public.coin_wallets (
  user_id            uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  balance            bigint NOT NULL DEFAULT 0 CONSTRAINT coin_wallets_non_negative CHECK (balance >= 0),
  lifetime_purchased bigint NOT NULL DEFAULT 0 CHECK (lifetime_purchased >= 0),
  lifetime_spent     bigint NOT NULL DEFAULT 0 CHECK (lifetime_spent >= 0),
  -- A frozen wallet cannot spend (fraud review); purchases and refunds still post.
  frozen_at          timestamptz,
  frozen_reason      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER coin_wallets_set_updated_at
  BEFORE UPDATE ON public.coin_wallets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Immutable ledger: every balance change, with a typed reference and an
-- idempotency key so a retried request is applied once.
CREATE TABLE public.coin_ledger (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  delta            bigint NOT NULL CHECK (delta <> 0),
  balance_after    bigint NOT NULL CHECK (balance_after >= 0),
  kind             text NOT NULL CHECK (kind IN ('purchase', 'purchase_refund', 'gift', 'boost', 'super_like',
                                                 'customization', 'feature', 'admin_adjustment')),
  reference_type   text NOT NULL CHECK (char_length(reference_type) BETWEEN 1 AND 40),
  reference_id     text NOT NULL CHECK (char_length(reference_id) BETWEEN 1 AND 200),
  idempotency_key  text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 200),
  note             text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coin_ledger_idempotent UNIQUE (user_id, idempotency_key)
);

CREATE INDEX coin_ledger_user_idx ON public.coin_ledger (user_id, id DESC);
CREATE INDEX coin_ledger_reference_idx ON public.coin_ledger (reference_type, reference_id);

CREATE TRIGGER coin_ledger_append_only
  BEFORE UPDATE OR DELETE ON public.coin_ledger
  -- Account deletion still cascades (nested trigger depth); direct edits are refused.
  FOR EACH ROW WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.prevent_mutation();

-- The only way to change a balance. Locks the wallet row, refuses a negative
-- result (SQLSTATE MC001) or spending from a frozen wallet (MC002), and returns
-- the existing row when the idempotency key was already used.
CREATE FUNCTION public.apply_coin_delta(
  p_user uuid, p_delta bigint, p_kind text, p_ref_type text, p_ref_id text, p_key text, p_note text
) RETURNS TABLE (ledger_id bigint, balance bigint, replayed boolean)
LANGUAGE plpgsql AS $$
DECLARE
  w public.coin_wallets%ROWTYPE;
  existing public.coin_ledger%ROWTYPE;
  next_balance bigint;
  new_id bigint;
BEGIN
  INSERT INTO public.coin_wallets (user_id) VALUES (p_user) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO w FROM public.coin_wallets WHERE user_id = p_user FOR UPDATE;

  SELECT * INTO existing FROM public.coin_ledger WHERE user_id = p_user AND idempotency_key = p_key;
  IF FOUND THEN
    IF existing.delta <> p_delta OR existing.kind <> p_kind THEN
      RAISE EXCEPTION 'idempotency key reused with different values' USING ERRCODE = 'MC003';
    END IF;
    RETURN QUERY SELECT existing.id, w.balance, true;
    RETURN;
  END IF;

  IF p_delta < 0 AND w.frozen_at IS NOT NULL AND p_kind NOT IN ('purchase_refund', 'admin_adjustment') THEN
    RAISE EXCEPTION 'wallet is frozen' USING ERRCODE = 'MC002';
  END IF;
  next_balance := w.balance + p_delta;
  IF next_balance < 0 THEN
    RAISE EXCEPTION 'insufficient coins' USING ERRCODE = 'MC001';
  END IF;

  INSERT INTO public.coin_ledger (user_id, delta, balance_after, kind, reference_type, reference_id, idempotency_key, note)
  VALUES (p_user, p_delta, next_balance, p_kind, p_ref_type, p_ref_id, p_key, p_note)
  RETURNING id INTO new_id;

  UPDATE public.coin_wallets
     SET balance = next_balance,
         lifetime_purchased = lifetime_purchased + CASE WHEN p_kind = 'purchase' THEN p_delta ELSE 0 END,
         lifetime_spent = lifetime_spent + CASE WHEN p_delta < 0 AND p_kind NOT IN ('purchase_refund', 'admin_adjustment')
                                                THEN -p_delta ELSE 0 END
   WHERE user_id = p_user;

  RETURN QUERY SELECT new_id, next_balance, false;
END;
$$;

-- Coin packages sold as consumable store products (same id on both stores).
CREATE TABLE public.coin_packages (
  id           text PRIMARY KEY CHECK (id ~ '^[a-z0-9_]{3,60}$'),
  product_id   text NOT NULL UNIQUE CHECK (char_length(product_id) BETWEEN 1 AND 200),
  coins        integer NOT NULL CHECK (coins > 0),
  bonus_coins  integer NOT NULL DEFAULT 0 CHECK (bonus_coins >= 0),
  is_active    boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 0,
  last_price_usd numeric(10, 2),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER coin_packages_set_updated_at
  BEFORE UPDATE ON public.coin_packages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.coin_packages (id, product_id, coins, sort_order) VALUES
  ('coins_100', 'minglo_coins_100', 100, 1),
  ('coins_500', 'minglo_coins_500', 500, 2),
  ('coins_1000', 'minglo_coins_1000', 1000, 3),
  ('coins_5000', 'minglo_coins_5000', 5000, 4),
  ('coins_10000', 'minglo_coins_10000', 10000, 5);

-- One row per store transaction, so a purchase credits coins once and a refund
-- takes them back once.
CREATE TABLE public.coin_purchases (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  package_id       text NOT NULL REFERENCES public.coin_packages (id),
  store            text NOT NULL,
  environment      text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  transaction_id   text NOT NULL CHECK (char_length(transaction_id) BETWEEN 1 AND 200),
  coins            integer NOT NULL CHECK (coins > 0),
  price_usd        numeric(12, 4),
  status           text NOT NULL DEFAULT 'credited' CHECK (status IN ('credited', 'refunded')),
  purchased_at     timestamptz NOT NULL,
  refunded_at      timestamptz,
  -- Coins already spent when the refund arrived (the wallet is frozen for review).
  refund_shortfall integer NOT NULL DEFAULT 0 CHECK (refund_shortfall >= 0),
  source           text NOT NULL CHECK (source IN ('webhook', 'sync')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coin_purchases_transaction UNIQUE (store, transaction_id)
);

CREATE INDEX coin_purchases_user_idx ON public.coin_purchases (user_id, purchased_at DESC);

-- Animated gift catalog; administrators can add custom gifts.
CREATE TABLE public.gift_catalog (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9_]{2,40}$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  coins       integer NOT NULL CHECK (coins BETWEEN 1 AND 1000000),
  animation   text NOT NULL CHECK (animation ~ '^[a-z0-9_]{2,40}$'),
  tier        text NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'premium', 'legendary')),
  is_active   boolean NOT NULL DEFAULT true,
  is_custom   boolean NOT NULL DEFAULT false,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER gift_catalog_set_updated_at
  BEFORE UPDATE ON public.gift_catalog
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.gift_catalog (id, name, coins, animation, tier, sort_order) VALUES
  ('rose', 'Rose', 10, 'rose', 'standard', 1),
  ('heart', 'Heart', 20, 'heart', 'standard', 2),
  ('teddy_bear', 'Teddy Bear', 50, 'teddy_bear', 'standard', 3),
  ('crown', 'Crown', 200, 'crown', 'premium', 4),
  ('diamond', 'Diamond', 500, 'diamond', 'premium', 5),
  ('luxury_car', 'Luxury Car', 2000, 'luxury_car', 'legendary', 6),
  ('private_jet', 'Private Jet', 5000, 'private_jet', 'legendary', 7),
  ('galaxy', 'Galaxy', 10000, 'galaxy', 'legendary', 8);

-- Gifts sent. The recipient receives the gift, never coins: creator earnings
-- and withdrawals are not offered.
CREATE TABLE public.gift_transactions (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  sender_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  recipient_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  gift_id          text NOT NULL REFERENCES public.gift_catalog (id),
  coins            integer NOT NULL CHECK (coins > 0),
  context          text NOT NULL CHECK (context IN ('chat', 'live', 'profile')),
  context_id       uuid,
  ledger_id        bigint NOT NULL REFERENCES public.coin_ledger (id),
  idempotency_key  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gift_transactions_not_self CHECK (sender_id <> recipient_id),
  CONSTRAINT gift_transactions_idempotent UNIQUE (sender_id, idempotency_key)
);

CREATE INDEX gift_transactions_sender_idx ON public.gift_transactions (sender_id, created_at DESC);
CREATE INDEX gift_transactions_recipient_idx ON public.gift_transactions (recipient_id, created_at DESC);
CREATE INDEX gift_transactions_context_idx ON public.gift_transactions (context, context_id, created_at DESC);

CREATE TRIGGER gift_transactions_append_only
  BEFORE UPDATE OR DELETE ON public.gift_transactions
  -- Account deletion still cascades (nested trigger depth); direct edits are refused.
  FOR EACH ROW WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.prevent_mutation();

-- Extra consumables bought with coins (Super Likes beyond the daily allowance).
CREATE TABLE public.consumable_credits (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('super_like')),
  remaining   integer NOT NULL DEFAULT 0 CHECK (remaining >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);

-- Administrator adjustments: who, why, and the ledger row they produced.
CREATE TABLE public.coin_admin_adjustments (
  id          uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  admin_id    uuid NOT NULL REFERENCES public.admin_users (id),
  delta       bigint NOT NULL CHECK (delta <> 0),
  reason      text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 500),
  ledger_id   bigint NOT NULL REFERENCES public.coin_ledger (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER coin_admin_adjustments_append_only
  BEFORE UPDATE OR DELETE ON public.coin_admin_adjustments
  -- Account deletion still cascades (nested trigger depth); direct edits are refused.
  FOR EACH ROW WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.prevent_mutation();

-- Signals for review: refunds after spending, velocity, gift farming, ledger mismatches.
CREATE TABLE public.coin_fraud_flags (
  id           uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('refund_after_spend', 'refund_abuse', 'velocity', 'gift_farming', 'ledger_mismatch')),
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES public.admin_users (id) ON DELETE SET NULL
);

CREATE INDEX coin_fraud_flags_open_idx ON public.coin_fraud_flags (created_at) WHERE resolved_at IS NULL;
CREATE UNIQUE INDEX coin_fraud_flags_one_open ON public.coin_fraud_flags (user_id, kind) WHERE resolved_at IS NULL;

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('coins.gifts', false, 'Send virtual gifts with Minglo Coins (Phase 11)'),
  ('coins.customization', false, 'Profile customization with coins (not built yet)'),
  ('creator.earnings', false, 'Creator earnings and cash withdrawals. Must stay off until legal, KYC, tax and payment-provider requirements are met.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('coins.prices', '{"boost": 300, "superLike": 60}', 'Coin price of a profile boost and of one extra Super Like', false),
  ('coins.dailySpendLimit', '50000', 'Most coins one member can spend per UTC day', false),
  ('coins.newAccountDailySpendLimit', '5000', 'Daily spend limit during the first 7 days of an account', false),
  ('coins.giftsPerMinute', '20', 'Gifts one member can send per minute', false),
  ('coins.refundsToFreeze', '2', 'Coin refunds in 30 days that freeze a wallet for review', false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.coin_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumable_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_admin_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_fraud_flags ENABLE ROW LEVEL SECURITY;
