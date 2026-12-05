/**
 * Creates a dashboard administrator. This is the only way to make the first
 * Super Admin; later admins can also be created by a Super Admin.
 *
 *   pnpm --filter @minglo/worker admin:create <email> <role> "<Display name>"
 *
 * Uses DATABASE_URL. Prints a one-time random password (never stored in
 * plain text). On first sign-in the admin must set up an authenticator app;
 * there is no way to use the dashboard without it.
 */
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { createPool } from '@minglo/database';

const ROLES = [
  'super_admin',
  'administrator',
  'moderator',
  'support',
  'finance',
  'marketing',
  'analyst',
];

async function main(): Promise<void> {
  const [email, role, displayName] = process.argv.slice(2);
  if (
    !email ||
    !/^[^\s@]+@[^\s@]+$/.test(email) ||
    !role ||
    !ROLES.includes(role) ||
    !displayName
  ) {
    console.error(`Usage: admin:create <email> <${ROLES.join('|')}> "<Display name>"`);
    process.exit(2);
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL must be set');
    process.exit(2);
  }
  const password = randomBytes(18).toString('base64url');
  const pool = createPool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role_id, password_hash, password_changed_at)
       SELECT $1, $2, id, $4, now() FROM admin_roles WHERE key = $3
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [email, displayName, role, await hash(password)],
    );
    if (!rows[0]) {
      console.error('An admin with this email already exists.');
      process.exitCode = 1;
      return;
    }
    await pool.query(
      `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
       VALUES (NULL, 'admin.created.cli', 'admin_user', $1, $2)`,
      [rows[0].id, { role }],
    );
    process.stdout.write(`Admin created: ${email} (${role})\n`);
    process.stdout.write(`One-time password (shown once, change it after sign-in): ${password}\n`);
  } finally {
    await pool.end();
  }
}

void main();
