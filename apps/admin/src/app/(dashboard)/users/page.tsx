import Link from 'next/link';
import { Card, EmptyPanel, PageHeader } from '@/components/ui';
import { adminFetch } from '@/lib/session';

interface Row {
  id: string;
  email: string | null;
  status: string;
  displayName: string | null;
  country: string | null;
  createdAt: string;
  isSynthetic: boolean;
}

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; cursor?: string }>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams(
    Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]),
  );
  const res = await adminFetch<{ items: Row[]; nextCursor: string | null }>(
    `/v1/admin/users?${qs.toString()}`,
  );
  return (
    <>
      <PageHeader title="Users" description="Search by user id, exact email or name prefix." />
      <form className="mb-6 flex flex-wrap gap-3">
        <input
          name="q"
          defaultValue={sp.q ?? ''}
          placeholder="Id, email or name"
          className="min-w-64 flex-1 rounded-xl border border-ink-700 bg-ink-900 px-4 py-2.5 text-sm"
        />
        <select
          name="status"
          defaultValue={sp.status ?? ''}
          className="rounded-xl border border-ink-700 bg-ink-900 px-3 py-2.5 text-sm"
        >
          <option value="">Any status</option>
          {['active', 'pending_verification', 'suspended', 'banned', 'deleted'].map((s) => (
            <option key={s} value={s}>
              {s.replace('_', ' ')}
            </option>
          ))}
        </select>
        <button className="brand-gradient rounded-full px-5 text-sm font-semibold">Search</button>
      </form>
      {!res.ok ? (
        <p className="text-sm text-red-400">{res.message}</p>
      ) : res.data.items.length === 0 ? (
        <EmptyPanel title="No members found" body="Try another id, email or name." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-ink-400">
              <tr>
                {['Name', 'Email', 'Country', 'Status', 'Joined'].map((h) => (
                  <th key={h} className="px-4 py-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {res.data.items.map((u) => (
                <tr key={u.id} className="border-t border-ink-800">
                  <td className="px-4 py-3">
                    <Link href={`/users/${u.id}`} className="font-semibold hover:underline">
                      {u.displayName ?? '(no profile)'}
                    </Link>
                    {u.isSynthetic && !u.displayName?.includes('(Dev)') ? (
                      <span className="ml-2 text-xs text-ink-400">(Dev)</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-ink-300">{u.email ?? '—'}</td>
                  <td className="px-4 py-3">{u.country ?? '—'}</td>
                  <td className="px-4 py-3">{u.status.replace('_', ' ')}</td>
                  <td className="px-4 py-3 text-ink-300">{u.createdAt.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {res.ok && res.data.nextCursor ? (
        <Link
          href={`/users?${new URLSearchParams({ ...sp, cursor: res.data.nextCursor }).toString()}`}
          className="mt-4 inline-block text-sm underline"
        >
          Next page
        </Link>
      ) : null}
    </>
  );
}
