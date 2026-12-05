import Link from 'next/link';
import { Card, EmptyPanel, PageHeader } from '@/components/ui';
import { adminFetch } from '@/lib/session';

interface Entry {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  createdAt: string;
  adminEmail: string | null;
}

export default async function AuditlogPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { cursor } = await searchParams;
  const res = await adminFetch<{ items: Entry[]; nextCursor: string | null }>(
    `/v1/admin/audit${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
  );
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every administrator action, append-only and partitioned by month."
      />
      {!res.ok ? (
        <p className="text-sm text-red-400">{res.message}</p>
      ) : res.data.items.length === 0 ? (
        <EmptyPanel title="No entries yet" body="Admin actions appear here as they happen." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-ink-400">
              <tr>
                {['When', 'Admin', 'Action', 'Target'].map((h) => (
                  <th key={h} className="px-4 py-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {res.data.items.map((e) => (
                <tr key={e.id} className="border-t border-ink-800">
                  <td className="px-4 py-3 text-ink-300">
                    {e.createdAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-4 py-3">{e.adminEmail ?? 'system'}</td>
                  <td className="px-4 py-3 font-mono text-xs">{e.action}</td>
                  <td className="px-4 py-3 text-ink-300">
                    {e.targetType === 'user' && e.targetId ? (
                      <Link href={`/users/${e.targetId}`} className="underline">
                        user
                      </Link>
                    ) : (
                      (e.targetType ?? '—')
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {res.ok && res.data.nextCursor ? (
        <Link
          href={`/audit?cursor=${res.data.nextCursor}`}
          className="mt-4 inline-block text-sm underline"
        >
          Older entries
        </Link>
      ) : null}
    </>
  );
}
