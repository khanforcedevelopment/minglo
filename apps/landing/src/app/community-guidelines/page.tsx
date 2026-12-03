import { LegalPage } from '@/components/Shell';

export const metadata = { title: 'Community Guidelines — Minglo' };

export default function Guidelines() {
  return (
    <LegalPage title="Community Guidelines" updated="3 December 2026">
      <p>
        Minglo is for meeting people with respect. These rules apply to profiles, messages, posts,
        calls and live streams.
      </p>
      <h2>Be real</h2>
      <ul>
        <li>Use your own photos and accurate information. No impersonation or fake accounts.</li>
        <li>You must be 18 or older.</li>
      </ul>
      <h2>Be respectful</h2>
      <ul>
        <li>No harassment, bullying, hate speech or threats.</li>
        <li>Never share someone’s intimate images without consent.</li>
        <li>Respect “no” — unwanted contact after being declined or blocked is not allowed.</li>
      </ul>
      <h2>Stay safe</h2>
      <ul>
        <li>No scams, requests for money or investment schemes.</li>
        <li>No solicitation or compensated dating arrangements.</li>
        <li>No nudity or sexual content in public areas, including live streams.</li>
      </ul>
      <h2>Reporting</h2>
      <p>
        Use Report on any profile, message or stream. Reports are confidential and reviewed by our
        moderation team.
      </p>
    </LegalPage>
  );
}
