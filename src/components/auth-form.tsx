'use client';

/**
 * Kirish va ro'yxatdan o'tish oynasi.
 *
 * Ikki usul: email+parol va Google. Telegram bilan kirish faqat mini ilova
 * orqali (Telegram ichida `initData` bilan) — widget va bot-orqali yo'l
 * olib tashlangan.
 * Google tugmasi faqat server tomonda sozlangan bo'lsagina ko'rsatiladi.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';
import { checkPasswordStrength } from '@/shared/validation';
import type { AuthOptions } from '@/shared/api';

/** Google rangli logotipi — rasmiy ranglarda SVG (rasmdagi kabi). */
function GoogleLogo() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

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

/**
 * Parol kuchi ko'rsatkichi.
 *
 * Birinchi ikki bo'lak — majburiy talab (`checkPasswordStrength`), qolgani
 * uzunlik va belgilar xilma-xilligi uchun. Rang yolg'iz ma'no tashimasligi
 * uchun yonida so'z ham yoziladi.
 */
const STRENGTH_LEVELS = [
  { tone: 'weak', label: 'zaif' },
  { tone: 'fair', label: 'o‘rtacha' },
  { tone: 'good', label: 'yaxshi' },
  { tone: 'good', label: 'kuchli' },
] as const;

function passwordScore(password: string): number {
  if (password === '') return 0;
  if (!checkPasswordStrength(password).ok) return 1;
  let score = 2;
  if (password.length >= 12) score += 1;
  if (/[^a-z0-9]/i.test(password)) score += 1;
  return Math.min(score, STRENGTH_LEVELS.length);
}

function PasswordStrength({ password }: { password: string }) {
  const score = passwordScore(password);
  const level = STRENGTH_LEVELS[score - 1];
  if (!level) return null;

  return (
    <div className={`auth__strength auth__strength--${level.tone}`} role="status">
      <span className="auth__strength-track" aria-hidden="true">
        {STRENGTH_LEVELS.map((_, index) => (
          <span
            key={index}
            className={`auth__strength-seg${index < score ? ' auth__strength-seg--on' : ''}`}
          />
        ))}
      </span>
      <span className="auth__strength-label">
        <span className="sr-only">Parol kuchi: </span>
        {level.label}
      </span>
    </div>
  );
}

/* Telegram Login Widget va bot-orqali kirish olib tashlandi — faqat mini ilova (Telegram ichida) qoldi. */

/* TelegramLogin olib tashlandi */

/* Telegram bot-orqali kirish olib tashlandi */

const ERROR_LABELS: Record<string, string> = {
  'google-off': 'Google orqali kirish sozlanmagan',
  'google-bekor': 'Google oynasi bekor qilindi',
  'google-notoliq': 'Google javobi to‘liq emas, qaytadan urining',
  'google-eskirgan': 'Kirish urinishi eskirdi, qaytadan boshlang',
  'google-xato': 'Google orqali kirish amalga oshmadi',
  'telegram-off': 'Telegram orqali kirish sozlanmagan',
  'telegram-sozlama': 'Telegram orqali kirish sozlanmagan',
  'telegram-notoliq': 'Telegram javobi to‘liq emas, qaytadan urining',
  'telegram-muddat': 'Telegram javobi eskirdi, qaytadan urining',
  // Imzo mos kelmasligi — kirayotgan odamning aybi emas, sozlamaniki.
  'telegram-imzo': 'Telegram imzosi tasdiqlanmadi — bot tokeni sayt sozlamasiga mos emas',
  'telegram-xato': 'Telegram orqali kirish amalga oshmadi',
};

/** Ikki manzil orasidagi almashtirgich. Havola — JS'siz ham ishlaydi. */
function AuthTabs({ mode }: { mode: 'signin' | 'signup' }) {
  return (
    <nav className="auth__tabs">
      <Link
        className={`auth__tab${mode === 'signin' ? ' auth__tab--active' : ''}`}
        href="/login"
        aria-current={mode === 'signin' ? 'page' : undefined}
      >
        Kirish
      </Link>
      <Link
        className={`auth__tab${mode === 'signup' ? ' auth__tab--active' : ''}`}
        href="/royxatdan-otish"
        aria-current={mode === 'signup' ? 'page' : undefined}
      >
        Ro‘yxatdan o‘tish
      </Link>
    </nav>
  );
}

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
      // Taklif bilan kelgan odam tayyor tashkilotga qo'shildi — nomlash qadami
      // faqat o'ziga tashkilot ochganlarga tegishli.
      router.replace(inviteToken ? '/tranzaksiyalar' : '/tashkilot/nomlash');
    } else {
      await call('auth.signIn', { identifier: email, password });
      if (inviteToken) await call('org.acceptInvite', { token: inviteToken }).catch(() => undefined);
      router.replace('/tranzaksiyalar');
    }
    router.refresh();
  });

  const oauthQuery = new URLSearchParams();
  if (inviteToken) oauthQuery.set('invite', inviteToken);
  const googleHref = `/api/auth/google/start${oauthQuery.size > 0 ? `?${oauthQuery.toString()}` : ''}`;
  const hasExternal = options.google;

  // Taklif havolasi bitta yo'lni ko'rsatadi (hisob bor yoki yo'q) — u yerda
  // almashtirgich chalg'itadi.
  const showTabs = signUpEnabled && !inviteToken;
  const twoStep = isSignUp && !inviteToken;

  /** Server maydon nomini aytgan bo'lsa — xato o'sha maydon tagida chiqadi. */
  const fieldError = (name: string): string | undefined => (form.field === name ? form.error : undefined);

  // Kirishda xato deyarli har doim email/parol juftligiga tegishli, shuning
  // uchun u alohida blok emas, parol maydonining tagida ko'rsatiladi.
  const signInError = !isSignUp && form.error ? form.error : undefined;
  const showErrorBlock = isSignUp && form.error !== '' && form.field === null;

  const providers = hasExternal ? (
    <div className={`auth__external auth__external--${isSignUp ? 'top' : 'bottom'}`}>
      {isSignUp ? null : (
        <div className="auth__divider">
          <span>yoki</span>
        </div>
      )}
      <div className="auth__providers">
        {options.google ? (
          <a className="auth__google" href={googleHref}>
            <GoogleLogo />
            Continue with Google
          </a>
        ) : null}
      </div>
      {isSignUp ? (
        <div className="auth__divider">
          <span>yoki email bilan</span>
        </div>
      ) : null}
    </div>
  ) : null;

  return (
    <>
      <div className="auth__brand">
        <span className="auth__logo" aria-hidden="true">
          ₴
        </span>
        <h1 className="auth__title">{appName}</h1>
      </div>

      {showTabs ? (
        <AuthTabs mode={mode} />
      ) : (
        <p className="auth__subtitle">
          {isSignUp ? 'Yangi hisob yarating — o‘z tashkilotingiz ochiladi' : 'Hisobingizga kiring'}
        </p>
      )}

      {externalError ? <FormError message={ERROR_LABELS[externalError] ?? 'Kirish amalga oshmadi'} /> : null}

      {isSignUp ? providers : null}

      {twoStep ? (
        <div className="auth__steps">
          <span className="auth__step auth__step--active">
            <span className="auth__step-num">1</span>
            Hisob
          </span>
          <span className="auth__step-line" aria-hidden="true" />
          <span className="auth__step">
            <span className="auth__step-num">2</span>
            Tashkilot
          </span>
        </div>
      ) : null}

      <form className="auth__form" onSubmit={form.submit}>
        <Field label={isSignUp ? 'Email' : 'Email yoki login'} error={fieldError('email')}>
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

        <Field
          label="Parol"
          hint={isSignUp ? 'Kamida 8 ta belgi, harf va raqam bo‘lsin' : undefined}
          error={signInError ?? fieldError('parol')}
        >
          {(id) => (
            <>
              <PasswordInput
                id={id}
                value={password}
                onChange={setPassword}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                placeholder={isSignUp ? 'kamida 8 ta belgi' : '••••••••'}
              />
              {isSignUp ? <PasswordStrength password={password} /> : null}
            </>
          )}
        </Field>

        {isSignUp ? (
          <Field label="Parolni takrorlang">
            {(id) => (
              <>
                <PasswordInput id={id} value={repeat} onChange={setRepeat} autoComplete="new-password" />
                {repeat !== '' && repeat === password ? <span className="auth__match">✓ mos</span> : null}
              </>
            )}
          </Field>
        ) : null}

        {showErrorBlock ? <FormError message={form.error} /> : null}

        <Button type="submit" variant="primary" block busy={form.busy}>
          {isSignUp ? (twoStep ? 'Davom etish →' : 'Ro‘yxatdan o‘tish') : 'Kirish'}
        </Button>
      </form>

      {twoStep ? <p className="auth__footnote">2-qadamda faqat tashkilot nomi so‘raladi</p> : null}

      {isSignUp ? null : providers}

      <div className={`auth__links${showTabs ? ' auth__links--center' : ''}`}>
        {isSignUp ? (
          showTabs ? null : <Link href="/login">Hisobingiz bormi? Kiring</Link>
        ) : (
          <>
            {signUpEnabled && !showTabs ? <Link href="/royxatdan-otish">Yangi hisob yaratish</Link> : null}
            {options.emailEnabled ? <Link href="/parolni-tiklash">Parolni unutdingizmi?</Link> : null}
          </>
        )}
      </div>
    </>
  );
}
