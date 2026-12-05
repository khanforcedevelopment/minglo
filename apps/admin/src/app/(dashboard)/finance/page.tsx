import Link from 'next/link';
import { Card, PageHeader } from '@/components/ui';
import { adminFetch, can, currentAdmin } from '@/lib/session';
import { AdjustForm } from './AdjustForm';
import { resolveFlag } from './actions';

interface Overview {
  totals: Record<string, number>;
  openFlags: { id: string; userId: string; kind: string; createdAt: string }[];
  adjustments: {
    id: string;
    userId: string;
    delta: number;
    reason: string;
    createdAt: string;
    adminEmail: string;
  }[];
}

const TOTALS: [string, string][] = [
  ['purchases30d', 'Coin purchases (30d, store)'],
  ['coinRevenueUsd30d', 'Coin revenue USD (30d, store-reported)'],
  ['refunds30d', 'Refunds (30d)'],
  ['gifts30d', 'Gifts sent (30d)'],
  ['frozenWallets', 'Frozen wallets'],
];

export default async function FinancePage() {
  const [res, me] = await Promise.all([adminFetch<Overview>('/v1/admin/finance'), currentAdmin()]);
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  const canAdjust = can(me, 'finance:adjust');
  const d = res.data;
  return (
    <>
      <PageHeader
        title="Finance"
        description="Minglo Coins only. Membership revenue lives in the stores and RevenueCat."
      />
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {TOTALS.map(([k, label]) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wider text-ink-400">{label}</p>
            <p className="mt-3 text-2xl font-bold">{(d.totals[k] ?? 0).toLocaleString('en')}</p>
          </Card>
        ))}
      </section>
      {canAdjust ? (
        <Card className="mt-6">
          <p className="mb-3 text-sm font-semibold">Adjust a balance (logged with your name)</p>
          <AdjustForm />
        </Card>
      ) : null}
      <div className="mt-6 grid gap-4 xl:grid-cols-2">
        <Card>
          <p className="mb-3 text-sm font-semibold">Open fraud flags</p>
          {d.openFlags.length === 0 ? (
            <p className="text-sm text-ink-400">None.</p>
          ) : (
            <ul className="divide-y divide-ink-800 text-sm">
              {d.openFlags.map((f) => (
                <li key={f.id} className="flex items-center justify-between py-2">
                  <span>
                    {f.kind.replaceAll('_', ' ')} ·{' '}
                    <Link href={`/users/${f.userId}`} className="underline">
                      member
                    </Link>{' '}
                    · {f.createdAt.slice(0, 10)}
                  </span>
                  {canAdjust ? (
                    <form action={resolveFlag}>
                      <input type="hidden" name="id" value={f.id} />
                      <button className="text-xs underline">Resolve</button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold">Recent adjustments</p>
          {d.adjustments.length === 0 ? (
            <p className="text-sm text-ink-400">None.</p>
          ) : (
            <ul className="divide-y divide-ink-800 text-sm">
              {d.adjustments.map((a) => (
                <li key={a.id} className="py-2">
                  <span className={a.delta > 0 ? 'text-emerald-300' : 'text-red-300'}>
                    {a.delta > 0 ? '+' : ''}
                    {a.delta}
                  </span>{' '}
                  · {a.reason} · {a.adminEmail} · {a.createdAt.slice(0, 10)}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
