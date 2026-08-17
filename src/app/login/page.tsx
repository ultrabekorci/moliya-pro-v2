import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { getConfig } from '@/server/services/config';
import { countUsers } from '@/server/services/users';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const session = await readSession();
  if (session) redirect('/yozuvlar');

  const [config, total] = await Promise.all([getConfig(), countUsers()]);

  return (
    <div className="auth">
      <div className="auth__card">
        <LoginForm organizationName={config.organizationName} configured={total > 0} />
      </div>
    </div>
  );
}
