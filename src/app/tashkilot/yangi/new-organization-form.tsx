'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';

export function NewOrganizationForm({ first }: { first: boolean }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const nameRef = useAutoFocus<HTMLInputElement>();

  const form = useFormSubmit(async () => {
    await call('org.create', { name });
    router.replace('/sozlamalar');
    router.refresh();
  });

  return (
    <>
      <h1 className="auth__title">{first ? 'Tashkilot oching' : 'Yangi tashkilot'}</h1>
      <p className="auth__subtitle">
        {first
          ? 'Barcha moliyaviy yozuvlar tashkilotga tegishli. Nomni keyin ham o‘zgartirish mumkin.'
          : 'Yangi tashkilotda siz egasi bo‘lasiz. Tashkilotlar orasida yuqoridagi almashtirgich orqali o‘tasiz.'}
      </p>

      <form className="auth__form" onSubmit={form.submit}>
        <Field label="Tashkilot nomi" hint="Masalan: Greenpen Holding">
          {(id) => (
            <input
              id={id}
              ref={nameRef}
              className="input"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              required
            />
          )}
        </Field>

        <FormError message={form.error} />

        <Button type="submit" variant="primary" block busy={form.busy}>
          Yaratish
        </Button>
      </form>
    </>
  );
}
