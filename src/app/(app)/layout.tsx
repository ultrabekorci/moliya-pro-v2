import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { dispatch } from '@/server/rpc';
import { AppProvider } from '@/components/providers';
import { AppHeader } from '@/components/app-header';
import { effectivePermissions } from '@/shared/permissions';
import { toPublicUser } from '@/server/services/users';
import type { Bootstrap } from '@/shared/api';
import type { Role } from '@/shared/types';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession();
  if (!session) redirect('/login');

  // Boshlang'ich ma'lumot serverda tayyorlanadi — sahifa bo'sh holatda chaqnamaydi.
  const response = await dispatch({ method: 'app.bootstrap', params: {} });
  if (!response.ok) redirect('/login');

  return (
    <AppProvider
      session={{
        expiresAt: session.expiresAt.toISOString(),
        user: toPublicUser(session.user),
        permissions: effectivePermissions(session.user.role as Role, session.user.permissions),
      }}
      bootstrap={response.data as Bootstrap}
    >
      <div className="app-shell">
        <AppHeader />
        <main className="content">{children}</main>
      </div>
    </AppProvider>
  );
}
