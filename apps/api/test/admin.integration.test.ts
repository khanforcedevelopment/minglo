import { hash } from '@node-rs/argon2';
import { totpCode, totpStep } from '@minglo/security/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, type Json, createHarness } from './harness';

describe('admin dashboard auth: password, mandatory TOTP, sessions, RBAC, lockout', () => {
  let h: Harness;
  let n = 0;

  beforeAll(async () => {
    h = await createHarness('admin');
  });
  afterAll(async () => {
    await h?.close();
  });

  const call = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    opts: { token?: string; body?: unknown } = {},
  ) => {
    const res = await h.app.inject({
      method,
      url,
      remoteAddress: `10.9.${Math.floor(++n / 200)}.${n % 200}`,
      headers: {
        ...(opts.token ? { authorization: `Admin ${opts.token}` } : {}),
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
      },
      payload: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    return { status: res.statusCode, body: (res.body ? res.json() : {}) as Json };
  };

  const createAdmin = async (role: string, email: string, password = 'Admin-pass-1234') => {
    const { rows } = await h.pool.query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role_id, password_hash)
       SELECT $1, 'Test admin (Dev)', id, $3 FROM admin_roles WHERE key = $2 RETURNING id`,
      [email, role, await hash(password)],
    );
    return rows[0]!.id;
  };

  /** Signs in, enrolling TOTP on first use. Returns the active token and the secret. */
  const signIn = async (email: string, secret?: string) => {
    const login = await call('POST', '/v1/admin/auth/login', {
      body: { email, password: 'Admin-pass-1234' },
    });
    expect(login.status).toBe(200);
    let s = secret;
    if (!s) {
      expect(login.body.stage).toBe('enroll_mfa');
      const setup = await call('POST', '/v1/admin/auth/mfa/setup', { token: login.body.token });
      expect(setup.status).toBe(200);
      expect(setup.body.otpauthUrl).toContain('otpauth://totp/');
      s = setup.body.secret as string;
    } else {
      expect(login.body.stage).toBe('pending_mfa');
    }
    // Use the next step for later sign-ins so a code is never reused.
    const step = totpStep() + (secret ? 1 : 0);
    const verify = await call('POST', '/v1/admin/auth/mfa/verify', {
      token: login.body.token,
      body: { code: totpCode(s, step) },
    });
    expect(verify.status).toBe(200);
    expect(verify.body.stage).toBe('active');
    return { token: verify.body.token as string, secret: s };
  };

  it('needs both password and TOTP; MFA-only sessions cannot use admin routes', async () => {
    await createAdmin('super_admin', 'root@minglo.invalid');
    const login = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'root@minglo.invalid', password: 'Admin-pass-1234' },
    });
    const early = await call('GET', '/v1/admin/auth/me', { token: login.body.token });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('MFA_SETUP_REQUIRED');

    const { token, secret } = await signIn('root@minglo.invalid');
    const me = await call('GET', '/v1/admin/auth/me', { token });
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('super_admin');
    expect(me.body.permissions).toContain('admins:manage');

    // Second sign-in asks for the code, never re-enrolment; the secret is sealed at rest.
    const again = await signIn('root@minglo.invalid', secret);
    expect(again.token).not.toBe(token);
    const { rows } = await h.pool.query(
      `SELECT totp_secret_sealed FROM admin_users WHERE email = 'root@minglo.invalid'`,
    );
    expect(rows[0].totp_secret_sealed).not.toContain(secret);
  });

  it('rejects member tokens, wrong passwords and unknown emails the same way', async () => {
    const member = await h.register();
    const res = await h.call('GET', '/v1/admin/auth/me', { token: member.token });
    expect(res.status).toBe(401);
    const unknown = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'nobody@minglo.invalid', password: 'x' },
    });
    const wrong = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'root@minglo.invalid', password: 'wrong-password' },
    });
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
  });

  it('enforces role permissions', async () => {
    await createAdmin('finance', 'money@minglo.invalid');
    const { token } = await signIn('money@minglo.invalid');
    const me = await call('GET', '/v1/admin/auth/me', { token });
    expect(me.status).toBe(200);
    expect(me.body.permissions).toContain('finance:adjust');
    expect(me.body.permissions).not.toContain('users:ban');
  });

  it('locks the account after repeated failures and logs out', async () => {
    await createAdmin('support', 'help@minglo.invalid');
    for (let i = 0; i < 5; i++) {
      await call('POST', '/v1/admin/auth/login', {
        body: { email: 'help@minglo.invalid', password: 'wrong-password' },
      });
    }
    const locked = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'help@minglo.invalid', password: 'Admin-pass-1234' },
    });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ADMIN_LOCKED');

    await h.pool.query(
      `UPDATE admin_users SET locked_until = NULL, failed_logins = 0 WHERE email = 'help@minglo.invalid'`,
    );
    const { token } = await signIn('help@minglo.invalid');
    expect((await call('POST', '/v1/admin/auth/logout', { token })).status).toBe(204);
    expect((await call('GET', '/v1/admin/auth/me', { token })).status).toBe(401);
  });

  it('rejects a reused TOTP code and writes the audit log', async () => {
    await createAdmin('analyst', 'stats@minglo.invalid');
    const { secret } = await signIn('stats@minglo.invalid');
    const login = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'stats@minglo.invalid', password: 'Admin-pass-1234' },
    });
    const reused = await call('POST', '/v1/admin/auth/mfa/verify', {
      token: login.body.token,
      body: { code: totpCode(secret, totpStep()) },
    });
    expect(reused.status).toBe(400);
    const { rows } = await h.pool.query(
      `SELECT action FROM admin_audit_logs l JOIN admin_users a ON a.id = l.admin_user_id
        WHERE a.email = 'stats@minglo.invalid' ORDER BY l.id`,
    );
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['admin.login.password', 'admin.mfa.enrolled']),
    );
  });
  it('runs the dashboard: counts, user search and details, suspend and restore, reports, audit', async () => {
    await createAdmin('moderator', 'mod@minglo.invalid');
    const mod = (await signIn('mod@minglo.invalid')).token;

    const member = await h.register();
    const other = await h.register();
    const dash = await call('GET', '/v1/admin/dashboard', { token: mod });
    expect(dash.status).toBe(200);
    expect(dash.body.totalUsers).toBeGreaterThanOrEqual(2);

    const found = await call('GET', `/v1/admin/users?q=${encodeURIComponent(member.email)}`, {
      token: mod,
    });
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0].id).toBe(member.userId);
    expect((await call('GET', `/v1/admin/users/${member.userId}`, { token: mod })).status).toBe(
      200,
    );

    // Moderators can suspend but not ban.
    const ban = await call('POST', `/v1/admin/users/${member.userId}/suspend`, {
      token: mod,
      body: { kind: 'ban', reasonCode: 'spam' },
    });
    expect(ban.status).toBe(403);
    const sus = await call('POST', `/v1/admin/users/${member.userId}/suspend`, {
      token: mod,
      body: { kind: 'suspension', reasonCode: 'harassment', days: 3 },
    });
    expect(sus.status).toBe(204);
    expect((await h.call('GET', '/v1/me', { token: member.token })).status).toBe(401);
    expect(
      (await call('POST', `/v1/admin/users/${member.userId}/restore`, { token: mod })).status,
    ).toBe(204);
    const { rows } = await h.pool.query(`SELECT status FROM users WHERE id = $1`, [member.userId]);
    expect(rows[0].status).toBe('active');

    await h.pool.query(
      `INSERT INTO user_reports (reporter_id, reported_id, reason) VALUES ($1, $2, 'spam_scam')`,
      [other.userId, member.userId],
    );
    const queue = await call('GET', '/v1/admin/reports', { token: mod });
    expect(queue.body.items.length).toBeGreaterThanOrEqual(1);
    const reportId = queue.body.items[0].id as string;
    expect(
      (
        await call('POST', `/v1/admin/reports/${reportId}`, {
          token: mod,
          body: { status: 'dismissed' },
        })
      ).status,
    ).toBe(204);

    // Moderators cannot read the audit log; the actions above are in it.
    expect((await call('GET', '/v1/admin/audit', { token: mod })).status).toBe(403);
    await createAdmin('administrator', 'ops@minglo.invalid');
    const ops = (await signIn('ops@minglo.invalid')).token;
    const audit = await call('GET', '/v1/admin/audit', { token: ops });
    expect(audit.status).toBe(200);
    expect(audit.body.items[0].adminEmail).toBe('ops@minglo.invalid');
    const log = await h.pool.query(
      `SELECT action FROM admin_audit_logs l JOIN admin_users a ON a.id = l.admin_user_id
        WHERE a.email = 'mod@minglo.invalid'`,
    );
    expect(log.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'user.viewed',
        'user.suspended',
        'user.restored',
        'report.dismissed',
      ]),
    );
  });
  it('reads config and changes flags only with config:write, clearing the public cache', async () => {
    await createAdmin('marketing', 'promo@minglo.invalid');
    const promo = (await signIn('promo@minglo.invalid')).token;
    const cfg = await call('GET', '/v1/admin/config', { token: promo });
    expect(cfg.status).toBe(200);
    expect(cfg.body.flags.find((f: Json) => f.key === 'growth.referrals')).toBeTruthy();
    const denied = await call('PATCH', '/v1/admin/config/flags/growth.referrals', {
      token: promo,
      body: { enabled: true },
    });
    expect(denied.status).toBe(403);

    await createAdmin('administrator', 'flags@minglo.invalid');
    const ops = (await signIn('flags@minglo.invalid')).token;
    await h.call('GET', '/v1/app-config'); // warm the public cache
    const on = await call('PATCH', '/v1/admin/config/flags/growth.referrals', {
      token: ops,
      body: { enabled: true, allowedCountries: ['PK', 'AE'] },
    });
    expect(on.status).toBe(204);
    const pub = await h.call('GET', '/v1/app-config');
    expect(pub.body.features['growth.referrals']).toBe(true);
    expect(
      (
        await call('PATCH', '/v1/admin/config/flags/no.such', {
          token: ops,
          body: { enabled: true },
        })
      ).status,
    ).toBe(404);
    await h.setFlag('growth.referrals', false);
  });
  it('lets a super admin create, disable and reset admins; admins change their own password', async () => {
    await createAdmin('super_admin', 'boss@minglo.invalid');
    const boss = (await signIn('boss@minglo.invalid')).token;
    const created = await call('POST', '/v1/admin/admins', {
      token: boss,
      body: { email: 'new@minglo.invalid', displayName: 'New (Dev)', role: 'support' },
    });
    expect(created.status).toBe(201);
    const pw = created.body.oneTimePassword as string;
    const dup = await call('POST', '/v1/admin/admins', {
      token: boss,
      body: { email: 'new@minglo.invalid', displayName: 'New (Dev)', role: 'support' },
    });
    expect(dup.body.error.code).toBe('ADMIN_EXISTS');

    // The new admin signs in with the one-time password, enrols TOTP and changes the password.
    const login = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'new@minglo.invalid', password: pw },
    });
    expect(login.body.stage).toBe('enroll_mfa');
    const setup = await call('POST', '/v1/admin/auth/mfa/setup', { token: login.body.token });
    const active = await call('POST', '/v1/admin/auth/mfa/verify', {
      token: login.body.token,
      body: { code: totpCode(setup.body.secret, totpStep()) },
    });
    const support = active.body.token as string;
    expect((await call('GET', '/v1/admin/admins', { token: support })).status).toBe(403);
    const change = await call('POST', '/v1/admin/auth/password', {
      token: support,
      body: { currentPassword: pw, newPassword: 'A-much-longer-pass-99' },
    });
    expect(change.status).toBe(204);

    // Reset MFA ends their sessions; disable blocks sign-in.
    const id = created.body.id as string;
    expect((await call('POST', `/v1/admin/admins/${id}/reset-mfa`, { token: boss })).status).toBe(
      204,
    );
    expect((await call('GET', '/v1/admin/auth/me', { token: support })).status).toBe(401);
    expect((await call('POST', `/v1/admin/admins/${id}/disable`, { token: boss })).status).toBe(
      204,
    );
    const blocked = await call('POST', '/v1/admin/auth/login', {
      body: { email: 'new@minglo.invalid', password: 'A-much-longer-pass-99' },
    });
    expect(blocked.status).toBe(401);
    const list = await call('GET', '/v1/admin/admins', { token: boss });
    expect(list.body.items.find((x: Json) => x.id === id).status).toBe('disabled');

    // Nobody can disable themselves (which also protects the last Super Admin).
    const meRes = await call('GET', '/v1/admin/auth/me', { token: boss });
    const self = await call('POST', `/v1/admin/admins/${meRes.body.id}/disable`, { token: boss });
    expect(self.body.error.code).toBe('ADMIN_SELF');
  });
  it('shows finance and makes audited coin adjustments that never go below zero', async () => {
    await createAdmin('finance', 'cash@minglo.invalid');
    const fin = (await signIn('cash@minglo.invalid')).token;
    const member = await h.register();
    const overview = await call('GET', '/v1/admin/finance', { token: fin });
    expect(overview.status).toBe(200);
    expect(overview.body.totals).toHaveProperty('purchases30d');

    const add = await call('POST', '/v1/admin/finance/adjust', {
      token: fin,
      body: { userId: member.userId, delta: 500, reason: 'Goodwill for a failed purchase' },
    });
    expect(add.status).toBe(200);
    expect(add.body.balance).toBe(500);
    const tooMuch = await call('POST', '/v1/admin/finance/adjust', {
      token: fin,
      body: { userId: member.userId, delta: -600, reason: 'Take back too much' },
    });
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_COINS');
    const wallet = await h.call('GET', '/v1/coins/wallet', { token: member.token });
    expect(wallet.body.balance).toBe(500);

    const after = await call('GET', '/v1/admin/finance', { token: fin });
    expect(after.body.adjustments[0].adminEmail).toBe('cash@minglo.invalid');

    // Support staff cannot see finance.
    await createAdmin('support', 'desk@minglo.invalid');
    const desk = (await signIn('desk@minglo.invalid')).token;
    expect((await call('GET', '/v1/admin/finance', { token: desk })).status).toBe(403);
  });
  it('reviews pending photos, verification selfies and held-back posts', async () => {
    await createAdmin('moderator', 'queue@minglo.invalid');
    const mod = (await signIn('queue@minglo.invalid')).token;
    const member = await h.register();
    const photo = await h.pool.query<{ id: string }>(
      `INSERT INTO profile_photos (user_id, position, object_key, thumb_key, width, height, content_hash)
       VALUES ($1, 5, 'photos/x.jpg', 'photos/x_t.jpg', 100, 100, 'hash-admin-test') RETURNING id`,
      [member.userId],
    );
    const ver = await h.pool.query<{ id: string }>(
      `INSERT INTO verification_requests (user_id, kind, pose_challenge, evidence_key)
       VALUES ($1, 'selfie', 'thumbs_up', 'verification/x.jpg') RETURNING id`,
      [member.userId],
    );
    const post = await h.pool.query<{ id: string }>(
      `INSERT INTO posts (author_id, kind, body, moderation_status) VALUES ($1, 'text', 'held', 'pending') RETURNING id`,
      [member.userId],
    );
    const q = await call('GET', '/v1/admin/content/queue', { token: mod });
    expect(q.status).toBe(200);
    const p = q.body.photos.find((x: Json) => x.id === photo.rows[0]!.id);
    expect(p.url).toBeTruthy();
    expect(q.body.verifications.find((x: Json) => x.id === ver.rows[0]!.id).selfieUrl).toBeTruthy();
    expect(q.body.posts.find((x: Json) => x.id === post.rows[0]!.id)).toBeTruthy();

    const dec = (kind: string, id: string, approved: boolean) =>
      call('POST', `/v1/admin/content/${kind}/${id}`, { token: mod, body: { approved } });
    expect((await dec('photos', photo.rows[0]!.id, false)).status).toBe(204);
    expect((await dec('photos', photo.rows[0]!.id, true)).status).toBe(404);
    expect((await dec('verifications', ver.rows[0]!.id, true)).status).toBe(204);
    expect((await dec('posts', post.rows[0]!.id, true)).status).toBe(204);
    const { rows } = await h.pool.query(
      `SELECT (SELECT moderation_status FROM profile_photos WHERE id = $1) AS photo,
              (SELECT is_verified FROM profiles WHERE user_id = $2) AS verified,
              (SELECT moderation_status FROM posts WHERE id = $3) AS post`,
      [photo.rows[0]!.id, member.userId, post.rows[0]!.id],
    );
    expect(rows[0]).toEqual({ photo: 'rejected', verified: true, post: 'approved' });

    // Support staff cannot moderate content.
    await createAdmin('support', 'help2@minglo.invalid');
    const desk = (await signIn('help2@minglo.invalid')).token;
    expect((await call('GET', '/v1/admin/content/queue', { token: desk })).status).toBe(403);
  });
  it('lists live streams and terminates one at once, with a log', async () => {
    await createAdmin('moderator', 'live-mod@minglo.invalid');
    const mod = (await signIn('live-mod@minglo.invalid')).token;
    const host = await h.register();
    const { rows } = await h.pool.query<{ id: string }>(
      `INSERT INTO live_streams (host_id, title, provider, channel, host_uid)
       VALUES ($1, 'Test (Dev)', 'agora', encode(gen_random_bytes(18), 'hex'), 7) RETURNING id`,
      [host.userId],
    );
    const id = rows[0]!.id;
    const list = await call('GET', '/v1/admin/content/live', { token: mod });
    expect(list.body.items.find((x: Json) => x.id === id)).toBeTruthy();
    const bad = await call('POST', `/v1/admin/content/live/${id}/terminate`, {
      token: mod,
      body: { reason: 'x' },
    });
    expect(bad.status).toBe(400);
    const stop = await call('POST', `/v1/admin/content/live/${id}/terminate`, {
      token: mod,
      body: { reason: 'Nudity in a public stream' },
    });
    expect(stop.status).toBe(204);
    const again = await call('POST', `/v1/admin/content/live/${id}/terminate`, {
      token: mod,
      body: { reason: 'Nudity in a public stream' },
    });
    expect(again.status).toBe(404);
    const st = await h.pool.query(
      `SELECT s.status, (SELECT count(*)::int FROM live_moderation_actions a WHERE a.stream_id = s.id AND a.action = 'terminate') AS n
         FROM live_streams s WHERE s.id = $1`,
      [id],
    );
    expect(st.rows[0]).toEqual({ status: 'terminated', n: 1 });
  });
  it('publishes and stops announcements that members then see', async () => {
    await createAdmin('marketing', 'ads@minglo.invalid');
    const mk = (await signIn('ads@minglo.invalid')).token;
    const bad = await call('POST', '/v1/admin/marketing/announcements', {
      token: mk,
      body: { kind: 'feature', title: 'x', body: 'y', actionPath: 'https://evil.example' },
    });
    expect(bad.status).toBe(400);
    const made = await call('POST', '/v1/admin/marketing/announcements', {
      token: mk,
      body: { kind: 'feature', title: 'Voice notes', body: 'Send voice notes in chat', days: 7 },
    });
    expect(made.status).toBe(201);
    await h.setFlag('growth.announcements', true);
    const member = await h.register();
    const seen = await h.call('GET', '/v1/growth/announcements', { token: member.token });
    expect((seen.body as unknown as Json[]).map((a: Json) => a.id)).toContain(made.body.id);
    expect(
      (await call('POST', `/v1/admin/marketing/announcements/${made.body.id}/stop`, { token: mk }))
        .status,
    ).toBe(204);
    const after = await h.call('GET', '/v1/growth/announcements', { token: member.token });
    expect((after.body as unknown as Json[]).map((a: Json) => a.id)).not.toContain(made.body.id);
    await h.setFlag('growth.announcements', false);
    const ov = await call('GET', '/v1/admin/marketing', { token: mk });
    expect(ov.body.announcements[0].title).toBe('Voice notes');
  });
});
