-- Minglo foundation: reference data (not synthetic — required in every environment).

INSERT INTO public.admin_roles (key, name, description) VALUES
  ('super_admin', 'Super Admin', 'Full platform control, including admin management'),
  ('administrator', 'Administrator', 'Operational control except admin management'),
  ('moderator', 'Moderator', 'Reviews reports and moderates content'),
  ('support', 'Customer Support', 'Assists users with account issues'),
  ('finance', 'Finance Manager', 'Subscriptions, purchases, ledger and refunds'),
  ('marketing', 'Marketing Manager', 'Campaigns, referrals and announcements'),
  ('analyst', 'Read-only Analyst', 'Aggregated analytics only');

INSERT INTO public.admin_permissions (key, description) VALUES
  ('dashboard:read', 'View aggregated dashboard metrics'),
  ('users:read', 'Search users and view authorized profile information'),
  ('users:suspend', 'Suspend and restore accounts'),
  ('users:ban', 'Permanently ban accounts'),
  ('verification:review', 'Review verification requests'),
  ('reports:review', 'Review user reports and appeals'),
  ('content:moderate', 'Moderate photos, posts, videos and streams'),
  ('live:terminate', 'Emergency termination of live streams'),
  ('finance:read', 'View subscriptions, purchases and ledger'),
  ('finance:adjust', 'Make audited wallet adjustments and refunds'),
  ('config:read', 'View application configuration'),
  ('config:write', 'Change feature flags and application settings'),
  ('marketing:manage', 'Manage campaigns, referrals and announcements'),
  ('admins:manage', 'Manage administrator accounts and roles'),
  ('audit:read', 'View the administrator audit log'),
  ('infra:read', 'View infrastructure health dashboards');

INSERT INTO public.admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.admin_roles r CROSS JOIN public.admin_permissions p
WHERE r.key = 'super_admin'
   OR (r.key = 'administrator' AND p.key <> 'admins:manage')
   OR (r.key = 'moderator' AND p.key IN ('dashboard:read', 'users:read', 'users:suspend', 'verification:review', 'reports:review', 'content:moderate', 'live:terminate'))
   OR (r.key = 'support' AND p.key IN ('dashboard:read', 'users:read', 'reports:review'))
   OR (r.key = 'finance' AND p.key IN ('dashboard:read', 'finance:read', 'finance:adjust'))
   OR (r.key = 'marketing' AND p.key IN ('dashboard:read', 'marketing:manage', 'config:read'))
   OR (r.key = 'analyst' AND p.key IN ('dashboard:read', 'infra:read'));

-- All features start disabled. Admins enable them per environment/region once ready.
INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('auth.email', false, 'Email registration (Phase 2)'),
  ('auth.phone', false, 'Phone registration with OTP (Phase 2)'),
  ('auth.google', false, 'Google Sign-In (Phase 2)'),
  ('auth.apple', false, 'Apple Sign-In (Phase 2)'),
  ('match.enabled', false, 'Minglo Match swipe experience (Phase 4)'),
  ('discover.enabled', false, 'Minglo Discover grid (Phase 5)'),
  ('social.feed', false, 'Social feed (Phase 6)'),
  ('messaging.enabled', false, 'Private messaging (Phase 7)'),
  ('calls.audio', false, 'Audio calls (Phase 8, requires compliance review)'),
  ('calls.video', false, 'Video calls (Phase 8, requires compliance review)'),
  ('live.enabled', false, 'Minglo Live (Phase 9, requires moderation review)'),
  ('live.battles', false, 'Host battles (optional)'),
  ('payments.subscriptions', false, 'Memberships via RevenueCat (Phase 10)'),
  ('payments.coins', false, 'Minglo Coins purchases (Phase 11)'),
  ('ads.enabled', false, 'AdMob advertising (Phase 12)'),
  ('rewards.dailyCheckIn', false, 'Daily check-in rewards (optional)'),
  ('creator.cashout', false, 'Creator cash withdrawals — must stay disabled until legal/KYC/tax approval');

INSERT INTO public.app_settings (key, value, description, is_public) VALUES
  ('brand.appName', '"Minglo"', 'Application display name', true),
  ('brand.tagline', '"Meet. Match. Mingle."', 'Application tagline', true),
  ('app.maintenanceMode', 'false', 'When true, clients show a maintenance screen', true),
  ('app.minimumSupportedVersion', '"0.1.0"', 'Clients below this version must update', true),
  ('support.email', '"support@minglo.example"', 'Public support contact (placeholder until domain is confirmed)', true),
  ('limits.free.dailyLikes', '50', 'Daily likes for Minglo Free', false),
  ('limits.messageRequestsPerDay', '10', 'Daily non-match message requests', false);

INSERT INTO public.interests (slug, category) VALUES
  ('travel', 'lifestyle'), ('coffee', 'food'), ('cooking', 'food'), ('fitness', 'sports'),
  ('football', 'sports'), ('cricket', 'sports'), ('yoga', 'wellness'), ('hiking', 'outdoors'),
  ('photography', 'creative'), ('music', 'creative'), ('art', 'creative'), ('dancing', 'creative'),
  ('movies', 'entertainment'), ('gaming', 'entertainment'), ('anime', 'entertainment'),
  ('reading', 'learning'), ('languages', 'learning'), ('technology', 'learning'),
  ('fashion', 'lifestyle'), ('pets', 'lifestyle'), ('volunteering', 'community'),
  ('entrepreneurship', 'career'), ('foodie', 'food'), ('nightlife', 'lifestyle');
