import { LegalPage } from '@/components/Shell';
import { site } from '@/lib';

export const metadata = { title: 'Privacy Policy — Minglo' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="3 December 2026">
      <h2>1. Who we are</h2>
      <p>
        Minglo (“we”) operates the Minglo mobile application. Contact: {site.supportEmail}. [Legal
        entity name and address to be confirmed.]
      </p>
      <h2>2. Information we collect</h2>
      <ul>
        <li>
          Account data: email or phone number, date of birth, display name, gender and preferences.
        </li>
        <li>Profile content you choose to share: photos, bio, interests and prompts.</li>
        <li>
          Approximate location, used to show people nearby. We never show your exact location to
          other users.
        </li>
        <li>Messages and interactions, used to deliver the service and keep it safe.</li>
        <li>Device and usage data, such as app version and crash reports.</li>
        <li>
          Purchase records processed by Google Play or the Apple App Store. We do not receive your
          card details.
        </li>
      </ul>
      <h2>3. How we use information</h2>
      <ul>
        <li>To provide matching, discovery, messaging and other features you request.</li>
        <li>
          To keep Minglo safe: age assurance, fraud and spam prevention, moderation and enforcing
          our rules.
        </li>
        <li>To comply with legal obligations.</li>
      </ul>
      <h2>4. Sharing</h2>
      <p>
        We do not sell personal data. We share data with service providers that host and operate
        Minglo under contract, and with authorities where legally required.
      </p>
      <h2>5. Retention</h2>
      <p>
        We keep data while your account is active and delete it after account deletion, except where
        retention is legally required.
      </p>
      <h2>6. Your rights</h2>
      <p>
        Depending on where you live, you may access, correct, export or delete your data, and object
        to certain processing. Contact {site.supportEmail}.
      </p>
      <h2>7. Adults only</h2>
      <p>
        Minglo is strictly for people aged 18 or over. We delete accounts we believe belong to
        minors.
      </p>
    </LegalPage>
  );
}
