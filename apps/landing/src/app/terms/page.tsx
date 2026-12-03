import { LegalPage } from '@/components/Shell';

export const metadata = { title: 'Terms of Service — Minglo' };

export default function Terms() {
  return (
    <LegalPage title="Terms of Service" updated="3 December 2026">
      <h2>1. Eligibility</h2>
      <p>
        You must be at least 18 years old and legally able to enter this agreement. One account per
        person.
      </p>
      <h2>2. Your account</h2>
      <p>
        Keep your credentials secure. You are responsible for activity on your account. Provide
        accurate information, including your date of birth.
      </p>
      <h2>3. Acceptable use</h2>
      <p>
        Follow the Community Guidelines. Harassment, impersonation, scams, solicitation, compensated
        dating arrangements and illegal content are prohibited.
      </p>
      <h2>4. Purchases</h2>
      <p>
        Subscriptions and Minglo Coins are purchased through Google Play or the App Store and
        governed by their terms. Minglo Coins have no cash value and cannot be transferred,
        exchanged or withdrawn.
      </p>
      <h2>5. Content</h2>
      <p>
        You keep ownership of content you post and grant Minglo a licence to host and display it to
        provide the service.
      </p>
      <h2>6. Safety and enforcement</h2>
      <p>
        We may remove content, restrict features or suspend accounts that break these terms. You can
        appeal enforcement decisions.
      </p>
      <h2>7. Disclaimers and liability</h2>
      <p>[To be completed by legal counsel for each launch jurisdiction.]</p>
    </LegalPage>
  );
}
