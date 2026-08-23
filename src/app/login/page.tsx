import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { authPageData } from '@/lib/auth-page';
import { AuthForm } from '@/components/auth-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await readSession();
  if (session) redirect('/yozuvlar');

  const [{ status, options }, params] = await Promise.all([authPageData(), searchParams]);
  const error = typeof params.error === 'string' ? params.error : null;

  return (
    <main className="auth">
      <section className="auth__intro" aria-label="Moliya-Pro haqida">
        <div className="auth__intro-top">
          <span className="auth__mark" aria-hidden="true">₴</span>
          <span className="auth__eyebrow">MOLIYA-PRO</span>
        </div>
        <div className="auth__intro-copy">
          <p className="auth__kicker">Moliyangiz. Aniqroq.</p>
          <h2>Biznesingiz uchun xotirjam boshqaruv.</h2>
          <p className="auth__intro-text">Daromadlar, xarajatlar va jamoa ishlarini bitta sodda tizimda nazorat qiling.</p>
        </div>
        <div className="auth__signal" aria-hidden="true">
          <span className="auth__signal-line" />
          <span className="auth__signal-dot" />
          <span className="auth__signal-line auth__signal-line--short" />
        </div>
        <p className="auth__quote">“Aniq raqamlar — yaxshi qarorlarning boshlanishi.”</p>
      </section>
      <section className="auth__card" aria-label="Hisobga kirish">
        <AuthForm
          mode="signin"
          appName={status.appName}
          options={options}
          signUpEnabled={status.signUpEnabled}
          externalError={error}
        />
      </section>
    </main>
  );
}
