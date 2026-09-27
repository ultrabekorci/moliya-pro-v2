import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { authPageData } from '@/lib/auth-page';
import { NameOrganizationForm } from './name-organization-form';

export const dynamic = 'force-dynamic';

/**
 * Ro'yxatdan o'tishning 2-qadami.
 *
 * Hisob ochilganda tashkilot allaqachon yaratilgan (`onboard`) — bu yerda
 * faqat uning nomi so'raladi. Shuning uchun qadam majburiy emas: o'tkazib
 * yuborilsa, tashkilot avtomatik qo'yilgan nom bilan qoladi.
 */
export default async function NameOrganizationPage() {
  const session = await readSession();
  if (!session) redirect('/login');
  if (!session.organization) redirect('/organization/new');

  const { status } = await authPageData();

  return (
    <div className="auth">
      <div className="auth__card">
        <div className="auth__brand">
          <span className="auth__logo" aria-hidden="true">
            ₴
          </span>
          <h1 className="auth__title">{status.appName}</h1>
        </div>

        <div className="auth__steps">
          <span className="auth__step auth__step--done">
            <span className="auth__step-num" aria-hidden="true">
              ✓
            </span>
            Hisob
          </span>
          <span className="auth__step-line" aria-hidden="true" />
          <span className="auth__step auth__step--active">
            <span className="auth__step-num">2</span>
            Tashkilot
          </span>
        </div>

        <NameOrganizationForm currentName={session.organization.name} />
      </div>
    </div>
  );
}
