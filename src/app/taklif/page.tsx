import Link from 'next/link';
import { readSession } from '@/server/session';
import { dispatch } from '@/server/rpc';
import { authPageData } from '@/lib/auth-page';
import { AuthForm } from '@/components/auth-form';
import { TelegramMiniAppGate } from '@/components/telegram-mini-app';
import { ROLE_LABELS } from '@/shared/permissions';
import type { InvitePreview } from '@/shared/api';
import { AcceptInvite } from './accept-invite';

export const dynamic = 'force-dynamic';

/**
 * Taklif havolasi.
 *
 * Kirmagan odam shu yerdayoq hisob ochadi (yoki kiradi) — taklif tokeni
 * formaga uzatiladi va ro'yxatdan o'tish tugagach a'zolik darhol beriladi.
 */
export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = typeof params.token === 'string' ? params.token : '';

  const response = token ? await dispatch({ method: 'org.invitePreview', params: { token } }) : null;

  if (!response?.ok) {
    return (
      <div className="auth">
        <div className="auth__card">
          <h1 className="auth__title">Taklif yaroqsiz</h1>
          <p className="auth__subtitle">
            Havola muddati o‘tgan, bekor qilingan yoki allaqachon ishlatilgan. Sizni taklif qilgan odamdan yangi
            havola so‘rang.
          </p>
          <div className="auth__links">
            <Link href="/login">Kirish sahifasi</Link>
          </div>
        </div>
      </div>
    );
  }

  const preview = response.data as InvitePreview;
  const session = await readSession();

  if (session) {
    return (
      <div className="auth">
        <div className="auth__card">
          <h1 className="auth__title">Taklif</h1>
          <p className="auth__subtitle">
            Sizni «{preview.organizationName}» tashkilotiga {ROLE_LABELS[preview.role].toLowerCase()} sifatida
            taklif qilishdi.
          </p>
          <p className="auth__note">
            Taklif {preview.email} manziliga yuborilgan. Siz {session.user.email ?? session.user.displayName}{' '}
            sifatida kirgansiz — qo‘shilsangiz a’zolik shu hisobingizga beriladi.
          </p>
          <AcceptInvite organizationName={preview.organizationName} token={token} />
          <div className="auth__links">
            <Link href="/tranzaksiyalar">Hozircha kerak emas</Link>
          </div>
        </div>
      </div>
    );
  }

  const { status, options } = await authPageData();

  return (
    <div className="auth">
      <div className="auth__card">
        <p className="auth__note">
          Sizni «{preview.organizationName}» tashkilotiga {ROLE_LABELS[preview.role].toLowerCase()} sifatida
          taklif qilishdi.
        </p>
        {/* Telegram ichida taklif ham avtomatik qabul qilinadi: kirish
            paytida token bilan birga yuboriladi. */}
        <TelegramMiniAppGate enabled={options.telegramMiniApp} inviteToken={token}>
          <AuthForm
            mode={preview.accountExists ? 'signin' : 'signup'}
            appName={status.appName}
            options={options}
            signUpEnabled={status.signUpEnabled}
            inviteToken={token}
            inviteEmail={preview.email}
          />
        </TelegramMiniAppGate>
      </div>
    </div>
  );
}
