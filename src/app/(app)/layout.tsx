import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { dispatch } from '@/server/rpc';
import { AppProvider } from '@/components/providers';
import { AppSidebar } from '@/components/app-sidebar';
import { TelegramBottomNav, TelegramMobileHeader } from '@/components/telegram-mobile-nav';
import { effectivePermissions } from '@/shared/permissions';
import { toPublicUser } from '@/server/services/accounts';
import { listMemberships, toOrganization } from '@/server/services/organizations';
import type { Bootstrap } from '@/shared/api';
import type { Role } from '@/shared/types';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession();
  if (!session) redirect('/login');

  // Hisob bor, lekin hali hech qanday tashkilotga a'zo emas — avval tashkilot.
  if (!session.organization || !session.membership) redirect('/organization/new');

  // Boshlang'ich ma'lumot serverda tayyorlanadi — sahifa bo'sh holatda chaqnamaydi.
  const response = await dispatch({ method: 'app.bootstrap', params: {} });
  if (!response.ok) redirect('/login');

  const [user, memberships] = await Promise.all([
    toPublicUser(session.user),
    listMemberships(session.user.id),
  ]);
  const role = session.membership.role as Role;

  return (
    <AppProvider
      // Tashkilot almashganda provayder butunlay qayta yaratilishi SHART:
      // aks holda React eski holatni saqlab qoladi va ekranda oldingi
      // tashkilotning nomi/katalogi qolib ketadi.
      key={session.organization.id}
      session={{
        expiresAt: session.expiresAt.toISOString(),
        user,
        organization: toOrganization(session.organization),
        role,
        permissions: effectivePermissions(role, session.membership.permissions),
        memberships,
      }}
      bootstrap={response.data as Bootstrap}
    >
      <div className="app-shell">
        <AppSidebar />
        <main className="content">
          <TelegramMobileHeader />
          {children}
        </main>
        <TelegramBottomNav />
      </div>
    </AppProvider>
  );
}
