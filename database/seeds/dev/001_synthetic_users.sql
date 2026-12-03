-- ============================================================================
-- SYNTHETIC DEVELOPMENT DATA — NOT REAL PEOPLE.
-- Loaded only when APP_ENV is development or test (enforced by the seed CLI).
-- Every account is flagged is_synthetic = true and uses the reserved
-- .invalid TLD so it can never receive email.
-- ============================================================================

INSERT INTO public.users (id, email, date_of_birth, status, is_synthetic, email_verified_at, last_active_at)
VALUES
  ('00000000-0000-7000-8000-000000000001', 'dev.ayesha@minglo.invalid', '1997-04-12', 'active', true, now(), now() - interval '5 minutes'),
  ('00000000-0000-7000-8000-000000000002', 'dev.omar@minglo.invalid',   '1994-09-30', 'active', true, now(), now() - interval '2 hours'),
  ('00000000-0000-7000-8000-000000000003', 'dev.lucia@minglo.invalid',  '1999-01-21', 'active', true, now(), now() - interval '1 day'),
  ('00000000-0000-7000-8000-000000000004', 'dev.yusuf@minglo.invalid',  '1991-06-05', 'active', true, now(), now() - interval '10 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (user_id, display_name, gender, bio, country_code, city, relationship_goal, languages, completion_percent)
VALUES
  ('00000000-0000-7000-8000-000000000001', 'Ayesha (Dev)', 'woman', '[Synthetic dev profile] Coffee, books and long walks.', 'PK', 'Lahore', 'long_term', '{en,ur}', 70),
  ('00000000-0000-7000-8000-000000000002', 'Omar (Dev)',   'man',   '[Synthetic dev profile] Weekend hiker.', 'AE', 'Dubai', 'friendship', '{en,ar}', 65),
  ('00000000-0000-7000-8000-000000000003', 'Lucía (Dev)',  'woman', '[Synthetic dev profile] Photographer.', 'ES', 'Madrid', 'figuring_out', '{es,en}', 80),
  ('00000000-0000-7000-8000-000000000004', 'Yusuf (Dev)',  'man',   '[Synthetic dev profile] Tech and cricket.', 'GB', 'London', 'long_term', '{en,ur}', 60)
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.user_preferences (user_id, interested_in) VALUES
  ('00000000-0000-7000-8000-000000000001', 'men'),
  ('00000000-0000-7000-8000-000000000002', 'women'),
  ('00000000-0000-7000-8000-000000000003', 'everyone'),
  ('00000000-0000-7000-8000-000000000004', 'women')
ON CONFLICT (user_id) DO NOTHING;
