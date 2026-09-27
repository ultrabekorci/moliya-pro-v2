import { authPageData } from '@/lib/auth-page';
import { NewPasswordForm, RequestResetForm } from './reset-form';

export const dynamic = 'force-dynamic';

export default async function PasswordResetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ options }, params] = await Promise.all([authPageData(), searchParams]);
  const token = typeof params.token === 'string' ? params.token : '';

  return (
    <div className="auth">
      <div className="auth__card">
        {token ? <NewPasswordForm token={token} /> : <RequestResetForm enabled={options.emailEnabled} />}
      </div>
    </div>
  );
}
