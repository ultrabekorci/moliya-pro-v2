'use client';

/**
 * Kirish va ro'yxatdan o'tish oynasi.
 *
 * Uchta usul bir xil hisobga olib keladi: email+parol, Google, Telegram.
 * Google/Telegram tugmalari faqat server tomonda sozlangan bo'lsagina
 * ko'rsatiladi (`auth.options`) — ishlamaydigan tugma ko'rinmaydi.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';
import { checkPasswordStrength } from '@/shared/validation';
import type { AuthOptions } from '@/shared/api';

export function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    // Tugma maydon USTIDA turadi — shunda parol maydoni qolganlari bilan
    // bir xil kenglikda bo'ladi va forma tekis ko'rinadi.
    <div className="password-input">
      <input
        id={id}
        className="input password-input__field"
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        required
      />
      <button
        className="password-input__toggle"
        type="button"
        tabIndex={-1}
        aria-label={visible ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? 'Yashirish' : "Ko‘rsatish"}
      </button>
    </div>
  );
}

/** Telegram Login Widget — rasmiy skript, sahifaga faqat sozlangan bo'lsa qo'shiladi. */
function TelegramButton({ botUsername, inviteToken }: { botUsername: string; inviteToken?: string | null }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    container.replaceChildren();

    const authUrl = new URL('/api/auth/telegram/callback', window.location.origin);
    if (inviteToken) authUrl.searchParams.set('invite', inviteToken);

    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.async = true;
    script.dataset.telegramLogin = botUsername;
    script.dataset.size = 'large';
    script.dataset.radius = '10';
    script.dataset.authUrl = authUrl.toString();
    script.dataset.requestAccess = 'write';
    container.appendChild(script);

    return () => container.replaceChildren();
  }, [botUsername, inviteToken]);

  return <div className="auth__telegram" ref={host} />;
}

const ERROR_LABELS: Record<string, string> = {
  'google-off': 'Google orqali kirish sozlanmagan',
  'google-bekor': 'Google oynasi bekor qilindi',
  'google-notoliq': 'Google javobi to‘liq emas, qaytadan urining',
  'google-eskirgan': 'Kirish urinishi eskirdi, qaytadan boshlang',
  'google-xato': 'Google orqali kirish amalga oshmadi',
  'telegram-off': 'Telegram orqali kirish sozlanmagan',
  'telegram-xato': 'Telegram orqali kirish amalga oshmadi',
};

export function AuthForm({
  mode,
  appName,
  options,
  signUpEnabled,
  inviteToken = null,
  inviteEmail = null,
  externalError = null,
}: {
  mode: 'signin' | 'signup';
  appName: string;
  options: AuthOptions;
  signUpEnabled: boolean;
  inviteToken?: string | null;
  inviteEmail?: string | null;
  externalError?: string | null;
}) {
  const router = useRouter();
  const isSignUp = mode === 'signup';

  const [email, setEmail] = useState(inviteEmail ?? '');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [displayName, setDisplayName] = useState('');
  const emailRef = useAutoFocus<HTMLInputElement>();

  const form = useFormSubmit(async () => {
    if (isSignUp) {
      if (password !== repeat) throw new Error('Parollar mos kelmadi');
      const strength = checkPasswordStrength(password);
      if (!strength.ok) throw new Error(strength.message ?? 'Parol talabga javob bermaydi');
      await call('auth.signUp', {
        email,
        password,
        displayName: displayName.trim() === '' ? undefined : displayName.trim(),
        inviteToken,
      });
    } else {
      await call('auth.signIn', { identifier: email, password });
      if (inviteToken) await call('org.acceptInvite', { token: inviteToken }).catch(() => undefined);
    }
    router.replace('/yozuvlar');
    router.refresh();
  });

  const oauthQuery = new URLSearchParams();
  if (inviteToken) oauthQuery.set('invite', inviteToken);
  const googleHref = `/api/auth/google/start${oauthQuery.size > 0 ? `?${oauthQuery.toString()}` : ''}`;
  const hasExternal = options.google || (options.telegram && options.telegramBotUsername);

  return (
    <>
      <div className="auth__brand">
        <span className="auth__logo" aria-hidden="true">
          ₴
        </span>
        <h1 className="auth__title">{appName}</h1>
      </div>
      <p className="auth__subtitle">
        {isSignUp ? 'Yangi hisob yarating — o‘z tashkilotingiz ochiladi' : 'Hisobingizga kiring'}
      </p>

      {externalError ? <FormError message={ERROR_LABELS[externalError] ?? 'Kirish amalga oshmadi'} /> : null}

      {hasExternal ? (
        <div className="auth__providers">
          {options.google ? (
            <a className="button button--ghost button--block auth__provider" href={googleHref}>
              <span aria-hidden="true">🇬</span> Google bilan davom etish
            </a>
          ) : null}
          {options.telegram && options.telegramBotUsername ? (
            <TelegramButton botUsername={options.telegramBotUsername} inviteToken={inviteToken} />
          ) : null}
          <div className="auth__divider">
            <span>yoki</span>
          </div>
        </div>
      ) : null}

      <form className="auth__form" onSubmit={form.submit}>
        <Field label="Email">
          {(id) => (
            <input
              id={id}
              ref={emailRef}
              className="input"
              type={isSignUp ? 'email' : 'text'}
              value={email}
              maxLength={160}
              autoComplete={isSignUp ? 'email' : 'username'}
              readOnly={Boolean(inviteEmail) && isSignUp}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          )}
        </Field>

        {isSignUp ? (
          <Field label="Ismingiz" hint="Ro‘yxatlarda shu nom ko‘rinadi">
            {(id) => (
              <input
                id={id}
                className="input"
                value={displayName}
                maxLength={60}
                autoComplete="name"
                onChange={(event) => setDisplayName(event.target.value)}
              />
            )}
          </Field>
        ) : null}

        <Field label="Parol" hint={isSignUp ? 'Kamida 8 ta belgi, harf va raqam bo‘lsin' : undefined}>
          {(id) => (
            <PasswordInput
              id={id}
              value={password}
              onChange={setPassword}
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              placeholder={isSignUp ? 'kamida 8 ta belgi' : '••••••••'}
            />
          )}
        </Field>

        {isSignUp ? (
          <Field label="Parolni takrorlang">
            {(id) => <PasswordInput id={id} value={repeat} onChange={setRepeat} autoComplete="new-password" />}
          </Field>
        ) : null}

        <FormError message={form.error} />

        <Button type="submit" variant="primary" block busy={form.busy}>
          {isSignUp ? 'Ro‘yxatdan o‘tish' : 'Kirish'}
        </Button>
      </form>

      <div className="auth__links">
        {isSignUp ? (
          <Link href="/login">Hisobingiz bormi? Kiring</Link>
        ) : (
          <>
            {signUpEnabled ? <Link href="/royxatdan-otish">Yangi hisob yaratish</Link> : null}
            {options.emailEnabled ? <Link href="/parolni-tiklash">Parolni unutdingizmi?</Link> : null}
          </>
        )}
      </div>
    </>
  );
}
