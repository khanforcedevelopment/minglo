import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/Sidebar';
import { isDevPreviewAllowed } from '@/lib/access';

export const dynamic = 'force-dynamic';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  // Defence in depth: the proxy also enforces this.
  if (!isDevPreviewAllowed()) redirect('/login');
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="flex-1 px-5 py-8 md:px-10">{children}</main>
    </div>
  );
}
