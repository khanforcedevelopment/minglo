import { isDevPreviewAllowed } from '@/lib/access';
import Link from 'next/link';

export default function Login() {
  const preview = isDevPreviewAllowed();
  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <div className="glass w-full max-w-md rounded-3xl p-8">
        <div className="brand-gradient mb-6 flex h-12 w-12 items-center justify-center rounded-2xl text-2xl font-extrabold">
          m
        </div>
        <h1 className="text-2xl font-bold">Minglo Admin</h1>
        <p className="mt-2 text-sm text-ink-300">
          Administrator sign-in with mandatory multi-factor authentication is delivered with the
          authentication and admin phases. Until then, this console is closed.
        </p>
        {preview ? (
          <Link
            href="/"
            className="brand-gradient mt-6 block rounded-full py-3 text-center text-sm font-semibold"
          >
            Open local development preview
          </Link>
        ) : (
          <p className="mt-6 rounded-xl border border-ink-700 bg-ink-900 p-4 text-sm text-ink-300">
            Access is disabled. On a developer machine set <code>ADMIN_DEV_PREVIEW=true</code> to
            open the local preview.
          </p>
        )}
      </div>
    </main>
  );
}
