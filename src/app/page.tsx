import { redirect } from 'next/navigation';
import { readSession } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * Kirish nuqtasi. Telegram mini ilovasi ham shu manzilni ochadi
 * (`?tgapp=1`), shuning uchun boshlang'ich qiymat — taklif tokeni —
 * kirish sahifasiga o'tkazib yuboriladi.
 *
 * Telegramning o'z ma'lumoti (`#tgWebAppData=…`) manzilning `#` qismida
 * yuradi va yo'naltirishda brauzer uni o'zi saqlab qoladi.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await readSession();
  if (session) redirect('/tranzaksiyalar');

  const start = (await searchParams).start;
  redirect(typeof start === 'string' && start !== '' ? `/login?start=${encodeURIComponent(start)}` : '/login');
}
