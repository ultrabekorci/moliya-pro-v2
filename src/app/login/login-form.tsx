'use client';

/**
 * Kirish ekrani va birinchi ishga tushirish (birinchi administratorni yaratish).
 *
 * "Sozlash" rejimi faqat bazada birorta ham foydalanuvchi bo'lmaganda ochiladi —
 * buni server tekshiradi, klientdagi bayroq shunchaki ko'rinish uchun.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';
import { checkPasswordStrength } from '@/shared/validation';

function PasswordInput({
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
    <div className="input-group">
      <input
        id={id}
        className="input"
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        required
      />
      <button
        className="input-affix"
        type="button"
        tabIndex={-1}
        aria-label="Parolni ko‘rsatish"
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? '🙈' : '👁'}
      </button>
    </div>
  );
}

export function LoginForm({
  organizationName,
  configured,
}: {
  organizationName: string;
  configured: boolean;
}) {
  const router = useRouter();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const loginRef = useAutoFocus<HTMLInputElement>();

  const form = useFormSubmit(async () => {
    if (configured) {
      await call('auth.login', { login, password });
    } else {
      if (password !== repeat) throw new Error('Parollar mos kelmadi');
      const strength = checkPasswordStrength(password);
      if (!strength.ok) throw new Error(strength.message ?? 'Parol talabga javob bermaydi');
      await call('auth.setup', { login, password });
    }
    router.replace('/yozuvlar');
    router.refresh();
  });

  return (
    <>
      <h1 className="auth__title">{organizationName || 'Moliya-Pro'}</h1>
      <p className="auth__subtitle">
        {configured ? 'Hisobingizga kiring' : 'Birinchi ishga tushirish — administrator hisobini yarating'}
      </p>
      {!configured ? (
        <p className="auth__note">
          Bu oyna faqat bir marta, tizimda hech qanday foydalanuvchi bo‘lmaganda ko‘rinadi.
        </p>
      ) : null}

      <form className="auth__form" onSubmit={form.submit}>
        <Field label="Login" hint={configured ? undefined : 'Faqat harf, raqam va . _ - belgilari'}>
          {(id) => (
            <input
              id={id}
              ref={loginRef}
              className="input"
              value={login}
              maxLength={32}
              autoComplete="username"
              onChange={(event) => setLogin(event.target.value)}
              required
            />
          )}
        </Field>

        <Field label="Parol" hint={configured ? undefined : 'Kamida 8 ta belgi, harf va raqam bo‘lsin'}>
          {(id) => (
            <PasswordInput
              id={id}
              value={password}
              onChange={setPassword}
              autoComplete={configured ? 'current-password' : 'new-password'}
              placeholder={configured ? '••••••••' : 'kamida 8 ta belgi'}
            />
          )}
        </Field>

        {!configured ? (
          <Field label="Parolni takrorlang">
            {(id) => (
              <PasswordInput id={id} value={repeat} onChange={setRepeat} autoComplete="new-password" />
            )}
          </Field>
        ) : null}

        <FormError message={form.error} />

        <Button type="submit" variant="primary" block busy={form.busy}>
          {configured ? 'Kirish' : 'Administrator yaratish'}
        </Button>
      </form>
    </>
  );
}
