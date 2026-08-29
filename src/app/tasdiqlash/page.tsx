import Link from 'next/link';
import { dispatch } from '@/server/rpc';

export const dynamic = 'force-dynamic';

/**
 * Email tasdiqlash havolasi. Token bir martalik — serverda darhol
 * ishlatilgan deb belgilanadi.
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = typeof params.token === 'string' ? params.token : '';

  const response = token ? await dispatch({ method: 'auth.verifyEmail', params: { token } }) : null;
  const ok = response?.ok === true;

  return (
    <div className="auth">
      <div className="auth__card">
        <h1 className="auth__title">{ok ? 'Email tasdiqlandi' : 'Havola yaroqsiz'}</h1>
        <p className="auth__subtitle">
          {ok
            ? 'Rahmat! Hisobingiz to‘liq faollashtirildi.'
            : 'Havola muddati o‘tgan yoki allaqachon ishlatilgan. Sozlamalardan yangi havola so‘rashingiz mumkin.'}
        </p>
        <div className="auth__links">
          <Link href="/tranzaksiyalar">Ilovaga o‘tish</Link>
        </div>
      </div>
    </div>
  );
}
