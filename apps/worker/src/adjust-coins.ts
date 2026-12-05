/**
 * Audited coin adjustment for finance staff until the admin dashboard exists
 * (Phase 13):
 *
 *   pnpm --filter @minglo/worker coins:adjust <userId> <delta> --admin <adminUserId> --reason "why"
 *
 * Uses DATABASE_URL. The admin must be an active Super Admin or Finance
 * Manager. The change is written to the coin ledger, the adjustments table and
 * the admin audit log together, and can never take a balance below zero.
 */
import { createPool } from '@minglo/database';
import { adjustCoins } from './coins';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const [userId, rawDelta] = process.argv.slice(2);
  const adminId = arg('admin');
  const reason = arg('reason');
  const delta = Number(rawDelta);
  if (
    !userId ||
    !UUID_RE.test(userId) ||
    !Number.isSafeInteger(delta) ||
    delta === 0 ||
    !adminId ||
    !UUID_RE.test(adminId) ||
    !reason
  ) {
    console.error('Usage: coins:adjust <userId> <delta> --admin <adminUserId> --reason "why"');
    process.exit(2);
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL must be set');
    process.exit(2);
  }
  const pool = createPool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    applicationName: 'minglo-coins-adjust',
  });
  try {
    const result = await adjustCoins(pool, { userId, delta, adminId, reason });
    console.warn(
      `Adjusted by ${delta}. New balance ${result.balance} (ledger ${result.ledgerId}).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error('coins:adjust failed:', (err as Error).message);
  process.exit(1);
});
