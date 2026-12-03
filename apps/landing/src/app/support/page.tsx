import { Shell } from '@/components/Shell';
import { site } from '@/lib';

export const metadata = { title: 'Support — Minglo' };

export default function Support() {
  return (
    <Shell>
      <section className="mx-auto max-w-3xl px-5 py-12">
        <h1 className="text-3xl font-extrabold tracking-tight">Contact & support</h1>
        <p className="mt-4 text-ink-300">
          Need help with your account, a safety concern or a question about Minglo? Email us and
          include the email or phone number linked to your account. Never share your password.
        </p>
        <a
          href={`mailto:${site.supportEmail}`}
          className="brand-gradient mt-6 inline-block rounded-full px-6 py-3 font-semibold"
        >
          {site.supportEmail}
        </a>
        <div className="mt-10 rounded-2xl border border-red-400/40 bg-red-400/10 p-5 text-sm text-red-100">
          If you or someone else is in immediate danger, contact your local emergency services
          first. To report child sexual abuse material, see our Child Safety Standards page.
        </div>
      </section>
    </Shell>
  );
}
