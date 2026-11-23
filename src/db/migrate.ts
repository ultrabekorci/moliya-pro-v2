/**
 * Migratsiyalarni qo'llash.
 *
 *   npm run db:migrate          — qo'lda, DATABASE_URL majburiy
 *   tsx src/db/migrate.ts --soft — deploy paytida: baza sozlanmagan bo'lsa
 *                                  ogohlantirib o'tib ketadi, build to'xtamaydi
 *
 * Vercel'da `build` skripti `--soft` bilan chaqiriladi, shuning uchun har bir
 * deployda sxema avtomatik yangilanadi va "relation does not exist" xatosi
 * umuman yuzaga kelmaydi.
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { normalizeConnectionString } from './index';
import { migrationSkipReason } from './migrate-policy';

const soft = process.argv.includes('--soft');

async function main(): Promise<void> {
  const skip = migrationSkipReason(process.env, soft);
  if (skip) {
    console.warn(`⚠ ${skip}`);
    return;
  }

  // Migratsiyalar (DDL) uchun to'g'ridan-to'g'ri ulanish afzal — Neon'ning
  // Vercel integratsiyasi uni `DATABASE_URL_UNPOOLED` sifatida beradi.
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

  if (!url) {
    const message = 'DATABASE_URL o‘rnatilmagan — migratsiyalar o‘tkazib yuborildi.';
    if (soft) {
      console.warn(`⚠ ${message}`);
      return;
    }
    console.error(message);
    process.exit(1);
  }

  const client = postgres(normalizeConnectionString(url), { max: 1, connect_timeout: 30, prepare: false });
  try {
    await migrate(drizzle(client), { migrationsFolder: './drizzle' });
    console.log('✔ Migratsiyalar qo‘llandi');
  } catch (error) {
    if (soft) {
      // Build'ni to'xtatmaymiz: ba'zan baza vaqtincha uxlab qolgan bo'ladi.
      // Xato ko'rinib turadi va keyingi deployda qayta urinib ko'riladi.
      console.error('⚠ Migratsiyalarni qo‘llab bo‘lmadi:', error instanceof Error ? error.message : error);
      return;
    }
    throw error;
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
