'use client';

/**
 * Kirish va ro'yxatdan o'tish oynasi.
 *
 * Uchta usul bir xil hisobga olib keladi: email+parol, Google, Telegram.
 * Google/Telegram tugmalari faqat server tomonda sozlangan bo'lsagina
 * ko'rsatiladi (`auth.options`) — ishlamaydigan tugma ko'rinmaydi.
 *
 * Ko'rinish: bitta markazlashgan karta, ustida «Kirish / Ro'yxatdan o'tish»
 * almashtirgichi. Kirishda Google/Telegram formadan PASTDA turadi (odatiy yo'l
 * — parol), ro'yxatdan o'tishda esa YUQORIDA (bir bosishda tugaydigan yo'l).
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';
import { checkPasswordStrength } from '@/shared/validation';
import type { AuthOptions, TelegramLoginStart } from '@/shared/api';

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

/**
 * Telegram bilan kirish (bot havolasi yo'li).
 *
 * Rasmiy Login Widget o'rniga shu yo'l tanlangan: widget odamdan telefon
 * raqamini so'raydi va tasdiq xabarini Telegram yuboradi — o'sha xabar
 * yetib bormasa kirish umuman imkonsiz va sababi ko'rinmaydi. Bu yerda esa
 * odam botni o'zi ochadi.
 *
 * Sahifada to'rt raqamli kod ko'rsatiladi va botdagi xabarda ham xuddi
 * shu kod turadi. Ular mos kelmasa — kirishni boshqa odam boshlagan.
 */
function TelegramButton({ inviteToken }: { inviteToken?: string | null }) {
  const router = useRouter();
  const [started, setStarted] = useState<TelegramLoginStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Kutish davri: har 2 soniyada holat so'raladi. Tasdiqlangach javob bilan
  // birga sessiya cookie'si keladi — qo'shimcha kirish qadami kerak emas.
  useEffect(() => {
    if (!started) return;
    let stopped = false;

    const timer = setInterval(async () => {
      try {
        const status = await call('auth.telegramCheck', {
          linkCode: started.linkCode,
          pollKey: started.pollKey,
        });
        if (stopped) return;
        if (status.status === 'expired') {
          setStarted(null);
          setError('Havolaning muddati o‘tdi — qaytadan urinib ko‘ring');
        } else if (status.status === 'ok') {
          stopped = true;
          clearInterval(timer);
          router.replace(status.session.organization ? '/tranzaksiyalar' : '/tashkilot/nomlash');
          router.refresh();
        }
      } catch {
        // Tarmoq uzilishi — keyingi urinishda o'zi tiklanadi.
      }
    }, 2000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [started, router]);

  const begin = async () => {
    setBusy(true);
    setError('');
    // Oyna bosish paytida ochiladi: `await` dan keyin ochilsa brauzer to'sadi.
    const popup = window.open('', '_blank');
    try {
      const result = await call('auth.telegramStart', { inviteToken });
      if (popup) popup.location.href = result.url;
      setStarted(result);
    } catch (cause) {
      popup?.close();
      setError(cause instanceof Error ? cause.message : 'Telegram bilan kirish amalga oshmadi');
    } finally {
      setBusy(false);
    }
  };

  if (!started) {
    return (
      <>
        <Button variant="ghost" block busy={busy} onClick={begin}>
          <span className="auth__provider-icon" aria-hidden="true">
            T
          </span>
          Telegram bilan kirish
        </Button>
        {error ? <FormError message={error} /> : null}
      </>
    );
  }

  return (
    <div className="auth__tg" role="status">
      <p className="auth__tg-text">
        Telegramda botdan xabar keldi. U yerdagi kod shu bo‘lsa — tasdiqlang:
      </p>
      <strong className="auth__tg-code">{started.confirmCode}</strong>
      <p className="auth__tg-links">
        <a href={started.url} target="_blank" rel="noreferrer">
          Telegramni ochish
        </a>
        <button type="button" className="auth__tg-cancel" onClick={() => setStarted(null)}>
          Bekor qilish
        </button>
      </p>
    </div>
  );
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
  const hasExternal = options.google || options.telegram;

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
          <a className="button button--ghost button--block auth__provider" href={googleHref}>
            <span className="auth__provider-icon" aria-hidden="true">
              G
            </span>
            Google bilan davom etish
          </a>
        ) : null}
        {options.telegram ? <TelegramButton inviteToken={inviteToken} /> : null}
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
