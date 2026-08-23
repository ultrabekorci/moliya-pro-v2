import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { authPageData } from '@/lib/auth-page';
import { AuthForm } from '@/components/auth-form';

export const dynamic = 'force-dynamic';

export default async function SignUpPage() {
  const session = await readSession();
  if (session) redirect('/yozuvlar');

  const { status, options } = await authPageData();
  if (!status.signUpEnabled) redirect('/login');

  return (
    <main className="auth auth--signup">
      <section className="auth__intro" aria-label="Moliya-Pro haqida">
        <div className="auth__intro-top">
          <span className="auth__mark" aria-hidden="true">₴</span>
          <span className="auth__eyebrow">MOLIYA-PRO</span>
        </div>
        <div className="auth__intro-copy">
          <p className="auth__kicker">Birinchi qadam</p>
          <h2>Moliyaviy tartibni bugundan boshlang.</h2>
          <p className="auth__intro-text">Hisobingizni yarating va biznesingizning muhim raqamlarini bitta sokin, aniq makonda boshqaring.</p>
        </div>
        <div className="auth__signal" aria-hidden="true">
          <span className="auth__signal-line" />
          <span className="auth__signal-dot" />
          <span className="auth__signal-line auth__signal-line--short" />
        </div>
        <p className="auth__quote">Bepul boshlang. O‘sishingiz bilan birga rivojlaning.</p>
      </section>
      <section className="auth__card" aria-label="Yangi hisob yaratish">
        <AuthForm mode="signup" appName={status.appName} options={options} signUpEnabled />
      </section>
    </main>
  );
}
