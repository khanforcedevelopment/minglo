import { Shell } from '@/components/Shell';
import { site } from '@/lib';

export const metadata = { title: 'Delete your account — Minglo' };

export default function DeleteAccount() {
  return (
    <Shell>
      <section className="prose-legal mx-auto max-w-3xl px-5 py-12">
        <h1 className="text-3xl font-extrabold tracking-tight">Delete your Minglo account</h1>
        <p>
          You can delete your account at any time. Deletion is permanent after a short grace period.
        </p>
        <h2>In the app (fastest)</h2>
        <ul>
          <li>Open Minglo and go to Profile → Settings → Delete account.</li>
          <li>Confirm your identity and choose Delete.</li>
        </ul>
        <h2>Without the app</h2>
        <p>
          Email{' '}
          <a
            className="text-brand-pink-light"
            href={`mailto:${site.supportEmail}?subject=Account%20deletion%20request`}
          >
            {site.supportEmail}
          </a>{' '}
          from the address linked to your account with the subject “Account deletion request”. We
          will verify the request before deleting anything.
        </p>
        <h2>What is deleted</h2>
        <p>
          Your profile, photos, matches, messages and preferences are deleted. Limited records may
          be retained where the law requires it (for example purchase records for tax purposes or
          safety reports), as described in the Privacy Policy.
        </p>
      </section>
    </Shell>
  );
}
