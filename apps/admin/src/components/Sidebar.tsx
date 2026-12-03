'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  { href: '/', label: 'Overview', icon: '◎' },
  { href: '/users', label: 'Users', icon: '◉' },
  { href: '/moderation', label: 'Moderation', icon: '⚑' },
  { href: '/finance', label: 'Finance', icon: '◈' },
  { href: '/configuration', label: 'Configuration', icon: '⚙' },
  { href: '/infrastructure', label: 'Infrastructure', icon: '▤' },
  { href: '/audit', label: 'Audit log', icon: '☰' },
];

export function Sidebar() {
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
        {NAV.map((item) => {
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
      <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200">
        Local development preview. No admin authentication yet — never expose this build publicly.
      </div>
    </aside>
  );
}
