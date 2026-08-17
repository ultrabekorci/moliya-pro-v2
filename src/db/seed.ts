/**
 * Boshlang'ich katalogni to'ldirish: `npm run db:seed`.
 * Administrator hisobi bu yerda yaratilmaydi — uni veb-ilovaning
 * "birinchi ishga tushirish" oynasi orqali yarating.
 */

import { seedDefaults } from '@/server/services/catalog';
import { getConfig } from '@/server/services/config';

async function main(): Promise<void> {
  const config = await getConfig();
  await seedDefaults(config.baseCurrency);
  console.log('✔ Boshlang‘ich katalog tayyor');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
