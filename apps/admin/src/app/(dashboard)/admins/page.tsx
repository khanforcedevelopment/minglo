import { Card, PageHeader } from '@/components/ui';
import { adminFetch, currentAdmin } from '@/lib/session';
import { CreateAdminForm } from './CreateAdminForm';
import { adminAction } from './actions';

interface Admin {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  mfaEnrolled: boolean;
  lastLoginAt: string | null;
}

export default async function AdminsPage() {
  const [res, me] = await Promise.all([
    adminFetch<{ items: Admin[] }>('/v1/admin/admins'),
    currentAdmin(),
  ]);
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  return (
    <>
      <PageHeader
        title="Admins"
        description="Staff accounts, roles and authenticator resets. All changes are logged."
      />
      <Card className="mb-4">
        <CreateAdminForm />
      </Card>
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-ink-400">
            <tr>
              {['Name', 'Email', 'Role', 'Status', 'Authenticator', 'Last sign-in', ''].map((h) => (
                <th key={h} className="px-4 py-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {res.data.items.map((a) => (
              <tr key={a.id} className="border-t border-ink-800">
                <td className="px-4 py-3 font-semibold">{a.displayName}</td>
                <td className="px-4 py-3 text-ink-300">{a.email}</td>
                <td className="px-4 py-3">{a.role.replace('_', ' ')}</td>
                <td className="px-4 py-3">{a.status}</td>
                <td className="px-4 py-3">{a.mfaEnrolled ? 'set up' : 'not yet'}</td>
                <td className="px-4 py-3 text-ink-300">
                  {a.lastLoginAt?.slice(0, 16).replace('T', ' ') ?? '—'}
                </td>
                <td className="px-4 py-3">
                  {a.id === me?.id ? (
                    <span className="text-xs text-ink-400">you</span>
                  ) : (
                    <form action={adminAction} className="flex gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <button
                        name="op"
                        value={a.status === 'active' ? 'disable' : 'enable'}
                        className="text-xs underline"
                      >
                        {a.status === 'active' ? 'Disable' : 'Enable'}
                      </button>
                      {a.mfaEnrolled ? (
                        <button name="op" value="reset-mfa" className="text-xs underline">
                          Reset authenticator
                        </button>
                      ) : null}
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
