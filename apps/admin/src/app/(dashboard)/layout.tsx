import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/Sidebar';
import { currentAdmin } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  // Every request re-checks the session (active, MFA-verified, not idle) with the API.
  const me = await currentAdmin();
  if (!me) redirect('/login');
  return (
    <div className="flex min-h-screen">
      <Sidebar role={me.role} permissions={me.permissions} />
      <main className="flex-1 px-5 py-8 md:px-10">{children}</main>
    </div>
  );
}
