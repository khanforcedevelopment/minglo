import { LegalPage } from '@/components/Shell';
import { site } from '@/lib';

export const metadata = { title: 'Child Safety Standards — Minglo' };

export default function ChildSafety() {
  return (
    <LegalPage title="Child Safety Standards" updated="3 December 2026">
      <p>
        Minglo has zero tolerance for child sexual abuse and exploitation (CSAE), including child
        sexual abuse material (CSAM).
      </p>
      <h2>Adults only</h2>
      <p>
        Minglo is restricted to users aged 18+. Age is collected at registration and additional age
        assurance is applied when there are signals that a user may be under 18.
      </p>
      <h2>Prevention and detection</h2>
      <ul>
        <li>Uploaded media is screened before it becomes visible.</li>
        <li>
          Users can report any profile, message or stream; child-safety reports are prioritised for
          human review.
        </li>
        <li>Accounts involved in CSAE are permanently banned.</li>
      </ul>
      <h2>Reporting to authorities</h2>
      <p>
        We report apparent CSAM to the relevant authorities, such as the National Center for Missing
        &amp; Exploited Children (NCMEC), and preserve evidence as required by law.
      </p>
      <h2>Contact</h2>
      <p>
        Child safety point of contact: {site.supportEmail} [dedicated address to be confirmed before
        launch].
      </p>
    </LegalPage>
  );
}
