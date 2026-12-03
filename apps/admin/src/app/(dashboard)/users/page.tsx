import { EmptyPanel, PageHeader, PhaseNotice } from '@/components/ui';

export default function UsersPage() {
  return (
    <>
      <PageHeader
        title="Users"
        description="Search, review and manage accounts. Suspensions, bans, verification reviews and deletion requests."
      />
      <div className="mb-6">
        <PhaseNotice phase={13}>
          This section is designed but not wired yet. It requires admin authentication, RBAC and
          audit logging first.
        </PhaseNotice>
      </div>
      <EmptyPanel
        title="Nothing to show yet"
        body="There is no production data in this environment. Records appear here once the related phase ships."
      />
    </>
  );
}
