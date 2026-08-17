/**
 * Mavjud tashkilotning bo'sh katalogini standart yozuvlar bilan to'ldiradi:
 * `npm run db:seed [tashkilot-slug]`.
 *
 * Odatda bu kerak emas — yangi tashkilot ochilganda katalog avtomatik
 * urug'lantiriladi. Skript qo'lda tuzatish uchun qoldirilgan.
 */

import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { organizations } from '@/db/schema';
import { seedDefaults } from '@/server/services/catalog';
import { getConfig } from '@/server/services/config';

async function main(): Promise<void> {
  const slug = process.argv[2];
  const rows = await db.select().from(organizations).orderBy(asc(organizations.createdAt));
  const organization = slug ? rows.find((row) => row.slug === slug) : rows[0];

  if (!organization) {
    console.error(
      slug
        ? `«${slug}» tashkiloti topilmadi.`
        : 'Bazada tashkilot yo‘q. Avval ilovada ro‘yxatdan o‘ting.',
    );
    process.exit(1);
  }

  const config = await getConfig(organization.id);
  await seedDefaults(organization.id, config.baseCurrency);
  console.log(`✔ «${organization.name}» uchun boshlang‘ich katalog tayyor`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
