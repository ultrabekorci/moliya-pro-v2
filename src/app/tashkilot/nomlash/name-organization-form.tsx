'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, Field, FormError, useAutoFocus, useFormSubmit } from '@/components/ui';

export function NameOrganizationForm({ currentName }: { currentName: string }) {
  const router = useRouter();
  const [name, setName] = useState(currentName);
  const nameRef = useAutoFocus<HTMLInputElement>();

  const form = useFormSubmit(async () => {
    const trimmed = name.trim();
    // Nom o'zgarmagan bo'lsa serverni bezovta qilishning hojati yo'q.
    if (trimmed !== '' && trimmed !== currentName) await call('org.rename', { name: trimmed });
    router.replace('/tranzaksiyalar');
    router.refresh();
  });

  return (
    <>
      <p className="auth__subtitle">
        Barcha yozuvlar shu tashkilotga tegishli bo‘ladi. Nomni keyin Sozlamalardan o‘zgartirsa bo‘ladi.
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
          Boshlash →
        </Button>
      </form>

      <div className="auth__links auth__links--center">
        <Link href="/tranzaksiyalar">Hozircha o‘tkazib yuborish</Link>
      </div>
    </>
  );
}
