import Link from 'next/link';
import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { listMemberships } from '@/server/services/organizations';
import { NewOrganizationForm } from './new-organization-form';

export const dynamic = 'force-dynamic';

export default async function NewOrganizationPage() {
  const session = await readSession();
  if (!session) redirect('/login');

  const memberships = await listMemberships(session.user.id);

  return (
    <div className="auth">
      <div className="auth__card">
        <NewOrganizationForm first={memberships.length === 0} />
        {memberships.length > 0 ? (
          <div className="auth__links">
            <Link href="/tranzaksiyalar">Orqaga</Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
