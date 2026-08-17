'use client';

/**
 * Parolni tiklash. Ikki bosqich bitta sahifada:
 *  - tokensiz kelinsa — email so'raladi va havola yuboriladi;
 *  - `?token=` bilan kelinsa — yangi parol o'rnatiladi.
 *
 * Email topilmasa ham "yuborildi" deyiladi: aks holda qaysi manzil ro'yxatdan
 * o'tganini tekshirib olish mumkin bo'lardi.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';
import { PasswordInput } from '@/components/auth-form';
import { checkPasswordStrength } from '@/shared/validation';

export function RequestResetForm({ enabled }: { enabled: boolean }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const emailRef = useAutoFocus<HTMLInputElement>();

  const form = useFormSubmit(async () => {
    await call('auth.requestPasswordReset', { email });
    setSent(true);
  });

  if (!enabled) {
    return (
      <>
        <h1 className="auth__title">Parolni tiklash</h1>
        <p className="auth__subtitle">
          Bu tizimda email yuborish sozlanmagan. Parolni tiklash uchun tashkilot administratoriga murojaat qiling.
        </p>
        <div className="auth__links">
          <Link href="/login">Kirish sahifasiga qaytish</Link>
        </div>
      </>
    );
  }

  if (sent) {
    return (
      <>
        <h1 className="auth__title">Havola yuborildi</h1>
        <p className="auth__subtitle">
          Agar bu manzil bilan hisob mavjud bo‘lsa, parolni tiklash havolasi yuborildi. Havola 1 soat amal qiladi.
        </p>
        <div className="auth__links">
          <Link href="/login">Kirish sahifasiga qaytish</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="auth__title">Parolni tiklash</h1>
      <p className="auth__subtitle">Hisobingiz emailini kiriting — yangi parol o‘rnatish havolasini yuboramiz.</p>

      <form className="auth__form" onSubmit={form.submit}>
        <Field label="Email">
          {(id) => (
            <input
              id={id}
              ref={emailRef}
              className="input"
              type="email"
              value={email}
              maxLength={160}
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          )}
        </Field>

        <FormError message={form.error} />

        <Button type="submit" variant="primary" block busy={form.busy}>
          Havola yuborish
        </Button>
      </form>

      <div className="auth__links">
        <Link href="/login">Kirish sahifasiga qaytish</Link>
      </div>
    </>
  );
}

export function NewPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [done, setDone] = useState(false);

  const form = useFormSubmit(async () => {
    if (password !== repeat) throw new Error('Parollar mos kelmadi');
    const strength = checkPasswordStrength(password);
    if (!strength.ok) throw new Error(strength.message ?? 'Parol talabga javob bermaydi');

    await call('auth.resetPassword', { token, password });
    setDone(true);
    router.refresh();
  });

  if (done) {
    return (
      <>
        <h1 className="auth__title">Parol yangilandi</h1>
        <p className="auth__subtitle">
          Xavfsizlik uchun barcha qurilmalardagi sessiyalar yopildi. Yangi parol bilan kiring.
        </p>
        <div className="auth__links">
          <Link href="/login">Kirish</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="auth__title">Yangi parol</h1>
      <p className="auth__subtitle">Yangi parolni ikki marta kiriting.</p>

      <form className="auth__form" onSubmit={form.submit}>
        <Field label="Yangi parol" hint="Kamida 8 ta belgi, harf va raqam bo‘lsin">
          {(id) => (
            <PasswordInput id={id} value={password} onChange={setPassword} autoComplete="new-password" />
          )}
        </Field>
        <Field label="Parolni takrorlang">
          {(id) => <PasswordInput id={id} value={repeat} onChange={setRepeat} autoComplete="new-password" />}
        </Field>

        <FormError message={form.error} />

        <Button type="submit" variant="primary" block busy={form.busy}>
          Parolni saqlash
        </Button>
      </form>
    </>
  );
}
