import { redirect } from 'next/navigation';
import { readSession, requireOrgContext } from '@/server/session';
import { buildBootstrap } from '@/server/rpc';
import { AppProvider } from '@/components/providers';
import { AppSidebar } from '@/components/app-sidebar';
import { AppTopbar } from '@/components/app-topbar';
import { TelegramMobileHeader } from '@/components/telegram-mobile-nav';
import { MobileDock } from '@/components/mobile-dock';
import { effectivePermissions } from '@/shared/permissions';
import { toPublicUser } from '@/server/services/accounts';
import { listMemberships, toOrganization } from '@/server/services/organizations';
import type { Role } from '@/shared/types';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession();
  if (!session) redirect('/login');

  // Hisob bor, lekin hali hech qanday tashkilotga a'zo emas — avval tashkilot.
  if (!session.organization || !session.membership) redirect('/organization/new');

  // Boshlang'ich ma'lumot serverda tayyorlanadi — sahifa bo'sh holatda chaqnamaydi.
  // Sessiya yuqorida o'qilgan, shuning uchun RPC orqali emas, to'g'ridan-to'g'ri.
  const [bootstrap, user, memberships] = await Promise.all([
    buildBootstrap(requireOrgContext(session)).catch((error: unknown) => {
      console.error('Bootstrap:', error);
      return null;
    }),
    toPublicUser(session.user),
    listMemberships(session.user.id),
  ]);
  if (!bootstrap) redirect('/login');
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
      bootstrap={bootstrap}
    >
      <div className="app-shell">
        <AppSidebar />
        <div className="app-main">
          <AppTopbar />
          <main className="content">
            <TelegramMobileHeader />
            {children}
          </main>
        </div>
        <MobileDock />
      </div>
    </AppProvider>
  );
}
