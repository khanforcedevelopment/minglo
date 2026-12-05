'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { signOut } from '@/app/login/actions';

const NAV = [
  { href: '/', label: 'Overview', icon: '◎', permission: 'dashboard:read' },
  { href: '/analytics', label: 'Analytics', icon: '◔', permission: 'dashboard:read' },
  { href: '/users', label: 'Users', icon: '◉', permission: 'users:read' },
  { href: '/moderation', label: 'Moderation', icon: '⚑', permission: 'reports:review' },
  { href: '/finance', label: 'Finance', icon: '◈', permission: 'finance:read' },
  { href: '/marketing', label: 'Marketing', icon: '✦', permission: 'marketing:manage' },
  { href: '/experiments', label: 'Experiments', icon: '⚗', permission: 'experiments:manage' },
  { href: '/configuration', label: 'Configuration', icon: '⚙', permission: 'config:read' },
  { href: '/infrastructure', label: 'Infrastructure', icon: '▤', permission: 'infra:read' },
  { href: '/audit', label: 'Audit log', icon: '☰', permission: 'audit:read' },
  { href: '/admins', label: 'Admins', icon: '♜', permission: 'admins:manage' },
];

/** Shows only the sections the admin's role allows; the API enforces the same rules. */
export function Sidebar({ role, permissions }: { role: string; permissions: string[] }) {
  const pathname = usePathname();
  return (
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-ink-800 bg-ink-900 px-4 py-6 md:flex">
      <div className="mb-8 flex items-center gap-3 px-2">
        <div className="brand-gradient flex h-9 w-9 items-center justify-center rounded-xl text-lg font-extrabold">
          m
        </div>
        <div>
          <p className="font-bold leading-tight">minglo</p>
          <p className="text-xs text-ink-400">Admin console</p>
        </div>
      </div>
      <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
        {NAV.filter((item) => permissions.includes(item.permission)).map((item) => {
          const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
                active
                  ? 'brand-gradient font-semibold text-white'
                  : 'text-ink-300 hover:bg-ink-800 hover:text-ink-50'
              }`}
            >
              <span aria-hidden className="w-4 text-center">
                {item.icon}
              </span>
              {item.label}
            </Link>
          );
        })}
      </nav>
      <form action={signOut} className="rounded-xl border border-ink-700 p-3 text-xs text-ink-300">
        <p>
          Signed in as <span className="font-semibold text-ink-50">{role.replace('_', ' ')}</span>
        </p>
        <div className="mt-2 flex gap-3">
          <Link href="/account" className="text-ink-50 underline">
            Password
          </Link>
          <button type="submit" className="text-ink-50 underline">
            Sign out
          </button>
        </div>
      </form>
    </aside>
  );
}
