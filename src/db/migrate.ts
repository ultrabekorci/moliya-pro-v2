/**
 * Migratsiyalarni qo'llash: `npm run db:migrate`.
 *
 * Vercel'da build vaqtida emas, qo'lda yoki CI qadamida ishga tushiriladi —
 * shunda bir nechta parallel deploy bir vaqtda sxemani o'zgartirmaydi.
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL o‘rnatilmagan.');
    process.exit(1);
  }

  const client = postgres(url, { max: 1 });
  try {
    await migrate(drizzle(client), { migrationsFolder: './drizzle' });
    console.log('✔ Migratsiyalar qo‘llandi');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
