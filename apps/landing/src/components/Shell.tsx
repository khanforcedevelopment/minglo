import Link from 'next/link';
import type { ReactNode } from 'react';
import { site } from '@/lib';

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label={`${site.name} home`}>
      <span className="brand-gradient flex h-9 w-9 items-center justify-center rounded-xl text-lg font-extrabold text-white">
        m
      </span>
      <span className="text-xl font-extrabold tracking-tight">minglo</span>
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="flex gap-5 text-sm text-ink-300" aria-label="Primary">
          <Link href="/support/" className="hover:text-ink-50">
            Support
          </Link>
          <Link href="/#download" className="hover:text-ink-50">
            Download
          </Link>
        </nav>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-ink-800">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-sm text-ink-400 md:flex-row md:items-center md:justify-between">
          <p>
            © {new Date().getFullYear()} {site.name}. Adults 18+ only.
          </p>
          <nav className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Legal">
            <Link href="/privacy/">Privacy Policy</Link>
            <Link href="/terms/">Terms of Service</Link>
            <Link href="/community-guidelines/">Community Guidelines</Link>
            <Link href="/child-safety/">Child Safety Standards</Link>
            <Link href="/delete-account/">Delete account</Link>
            <Link href="/support/">Contact</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <Shell>
      <article className="prose-legal mx-auto max-w-3xl px-5 py-12">
        <div className="mb-8 rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-200">
          DRAFT — this document is a working draft and must be reviewed by qualified legal counsel
          before Minglo launches.
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">{title}</h1>
        <p className="!mt-2 text-sm">Last updated: {updated}</p>
        {children}
      </article>
    </Shell>
  );
}
