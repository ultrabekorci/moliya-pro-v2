import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { authPageData } from '@/lib/auth-page';
import { AuthForm } from '@/components/auth-form';
import { TelegramMiniAppGate } from '@/components/telegram-mini-app';

export const dynamic = 'force-dynamic';

export default async function SignUpPage() {
  const session = await readSession();
  if (session) redirect('/tranzaksiyalar');

  const { status, options } = await authPageData();
  if (!status.signUpEnabled) redirect('/login');

  return (
    <div className="auth">
      <div className="auth__card">
        {/* Telegram ichida alohida ro'yxatdan o'tish yo'q: hisob birinchi
            kirishda o'sha Telegram ID ga bog'lab ochiladi. */}
        <TelegramMiniAppGate enabled={options.telegramMiniApp}>
          <AuthForm mode="signup" appName={status.appName} options={options} signUpEnabled />
        </TelegramMiniAppGate>
      </div>
    </div>
  );
}
