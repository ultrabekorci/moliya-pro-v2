import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { authPageData } from '@/lib/auth-page';
import { AuthForm } from '@/components/auth-form';

export const dynamic = 'force-dynamic';

export default async function SignUpPage() {
  const session = await readSession();
  if (session) redirect('/tranzaksiyalar');

  const { status, options } = await authPageData();
  if (!status.signUpEnabled) redirect('/login');

  return (
    <div className="auth">
      <div className="auth__card">
        <AuthForm mode="signup" appName={status.appName} options={options} signUpEnabled />
      </div>
    </div>
  );
}
