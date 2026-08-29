'use client';

import { useRouter } from 'next/navigation';
import { call } from '@/lib/api';
import { Button, FormError, useFormSubmit } from '@/components/ui';

export function AcceptInvite({ organizationName, token }: { organizationName: string; token: string }) {
  const router = useRouter();

  const form = useFormSubmit(async () => {
    await call('org.acceptInvite', { token });
    router.replace('/tranzaksiyalar');
    router.refresh();
  });

  return (
    <form className="auth__form" onSubmit={form.submit}>
      <FormError message={form.error} />
      <Button type="submit" variant="primary" block busy={form.busy}>
        «{organizationName}» tashkilotiga qo‘shilish
      </Button>
    </form>
  );
}
