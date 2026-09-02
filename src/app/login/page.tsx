import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';
import { authPageData } from '@/lib/auth-page';
import { AuthForm } from '@/components/auth-form';
import { TelegramMiniAppGate } from '@/components/telegram-mini-app';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await readSession();
  if (session) redirect('/tranzaksiyalar');

  const [{ status, options }, params] = await Promise.all([authPageData(), searchParams]);
  const error = typeof params.error === 'string' ? params.error : null;

  return (
    <div className="auth">
      <div className="auth__card">
        {/* Telegram ichida kirish o'zi bo'ladi — parol ham, Google ham
            so'ralmaydi. Tashqarida esa odatdagi forma. */}
        <TelegramMiniAppGate enabled={options.telegramMiniApp}>
          <AuthForm
            mode="signin"
            appName={status.appName}
            options={options}
            signUpEnabled={status.signUpEnabled}
            externalError={error}
          />
        </TelegramMiniAppGate>
      </div>
    </div>
  );
}
