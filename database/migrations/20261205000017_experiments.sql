-- Phase 14 (part 1): A/B experiments. Members are assigned to a variant by a
-- stable hash of (experiment key, user id), so the same member always sees the
-- same variant without storing anything until they are exposed. Exposures are
-- recorded once per member and experiment for analysis. Experiments never
-- change prices, safety rules or what a member is charged.

CREATE TABLE public.experiments (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.]{2,60}$'),
  description  text NOT NULL CHECK (char_length(description) BETWEEN 3 AND 300),
  -- [{"key": "control", "weight": 50}, {"key": "b", "weight": 50}]
  variants     jsonb NOT NULL CHECK (jsonb_typeof(variants) = 'array' AND jsonb_array_length(variants) BETWEEN 2 AND 6),
  -- Share of members in the experiment at all (0-100); the rest get the first variant and are not recorded.
  traffic      smallint NOT NULL DEFAULT 100 CHECK (traffic BETWEEN 0 AND 100),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'stopped')),
  started_at   timestamptz,
  stopped_at   timestamptz,
  created_by   uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER experiments_set_updated_at
  BEFORE UPDATE ON public.experiments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.experiment_exposures (
  experiment_key  text NOT NULL REFERENCES public.experiments (key) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  variant         text NOT NULL CHECK (char_length(variant) BETWEEN 1 AND 40),
  exposed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (experiment_key, user_id)
);

CREATE INDEX experiment_exposures_variant_idx ON public.experiment_exposures (experiment_key, variant);

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('analytics.experiments', false, 'A/B experiments: variant assignment and exposure logging (Phase 14)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.admin_permissions (key, description) VALUES
  ('experiments:manage', 'Create, start and stop A/B experiments')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.admin_roles r, public.admin_permissions p
WHERE p.key = 'experiments:manage' AND r.key IN ('super_admin', 'administrator', 'marketing')
ON CONFLICT DO NOTHING;

ALTER TABLE public.experiments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experiment_exposures ENABLE ROW LEVEL SECURITY;
