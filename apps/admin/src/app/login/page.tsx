import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';

export default function Login() {
  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <div className="glass w-full max-w-md rounded-3xl p-8">
        <div className="brand-gradient mb-6 flex h-12 w-12 items-center justify-center rounded-2xl text-2xl font-extrabold">
          m
        </div>
        <h1 className="text-2xl font-bold">Minglo Admin</h1>
        <p className="mt-2 text-sm text-ink-300">
          Staff only. Sign-in needs your password and an authenticator app code. Accounts are
          created by a Super Admin; there is no sign-up.
        </p>
        <LoginForm />
      </div>
    </main>
  );
}
