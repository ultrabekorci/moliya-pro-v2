/**
 * Ma'lumotlar bazasiga ulanish.
 *
 * Ulanish DANGASA (lazy) yaratiladi: `DATABASE_URL` faqat birinchi so'rov
 * paytida kerak bo'ladi. Shu sababli `next build` bazasiz ham o'tadi va
 * serverless funksiya sovuq ishga tushganda ortiqcha ulanish ochilmaydi.
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

type Database = ReturnType<typeof drizzle<typeof schema>>;

/**
 * Drayver tushunadigan ulanish parametrlari.
 *
 * Neon va boshqa xizmatlar ulanish satriga qo'shimcha parametrlar qo'shadi
 * (masalan `channel_binding=require`). `postgres.js` noma'lum parametrni
 * PostgreSQL'ga "startup parameter" sifatida uzatadi va server uni rad etadi:
 *   `unrecognized configuration parameter "channel_binding"`
 *
 * Shuning uchun panelidan nusxalangan satr qanday bo'lishidan qat'i nazar
 * ishlashi uchun faqat ma'lum parametrlar qoldiriladi.
 */
const SUPPORTED_PARAMS = new Set([
  'sslmode',
  'ssl',
  'application_name',
  'options',
  'search_path',
  'connect_timeout',
  'target_session_attrs',
]);

export function normalizeConnectionString(raw: string): string {
  try {
    const url = new URL(raw);
    const dropped: string[] = [];
    for (const key of Array.from(url.searchParams.keys())) {
      if (!SUPPORTED_PARAMS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
        dropped.push(key);
      }
    }
    if (dropped.length > 0) {
      console.warn(`DATABASE_URL: qo‘llab-quvvatlanmaydigan parametr(lar) olib tashlandi — ${dropped.join(', ')}`);
    }
    return url.toString();
  } catch {
    // URL sifatida o'qib bo'lmasa, o'zgartirmasdan uzatamiz — xatoni drayver aytadi.
    return raw;
  }
}

function connectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL o‘rnatilmagan. `.env.local` faylida ma’lumotlar bazasi manzilini ko‘rsating.',
    );
  }
  return normalizeConnectionString(url);
}

// Dev rejimida modul qayta yuklanganda yangi hovuz ochilmasligi uchun global keshi.
const globalForDb = globalThis as unknown as {
  __moliyaSql?: ReturnType<typeof postgres>;
  __moliyaDb?: Database;
};

function instance(): Database {
  if (!globalForDb.__moliyaDb) {
    globalForDb.__moliyaSql ??= postgres(connectionString(), {
      // Bitta ulanishda `Promise.all` dagi so'rovlar ham navbatma-navbat
      // bajarilardi — sahifa har bir so'rov uchun bazagacha borib-kelishni
      // kutardi. Bir nechta ulanish ularni haqiqatan parallel qiladi.
      // Supabase/Neon pooler (transaction mode) bunga mo'ljallangan.
      max: Number(process.env.DB_POOL_MAX) || 5,
      idle_timeout: 20,
      connect_timeout: 15,
      prepare: false,
      // Har bir yangi ulanishda `pg_type` dan turlar ro'yxatini so'ramaydi —
      // serverless'da bu har sovuq ishga tushishda qo'shimcha so'rov edi.
      // Massiv ustunlar yo'q, jsonb esa o'rnatilgan tur bo'yicha o'qiladi.
      fetch_types: false,
      // `DB_TRACE=1` — har bir SQL jurnalga (sekinlikni tekshirish uchun).
      ...(process.env.DB_TRACE ? { debug: (_c: number, q: string) => console.log('[sql]', q.replace(/\s+/g, ' ').slice(0, 110)) } : {}),
    });
    globalForDb.__moliyaDb = drizzle(globalForDb.__moliyaSql, { schema });
  }
  return globalForDb.__moliyaDb;
}

/**
 * `db` — haqiqiy klientga dangasa yo'naltiruvchi. Birinchi murojaatgacha
 * hech qanday ulanish ochilmaydi.
 */
export const db: Database = new Proxy({} as Database, {
  get(_target, property) {
    const real = instance() as unknown as Record<string | symbol, unknown>;
    const value = real[property];
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(real) : value;
  },
});

export type Db = Database;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Amalni bitta ma'lumotlar bazasi tranzaksiyasida bajaradi. */
export function transactional<T>(callback: (tx: Tx) => Promise<T>): Promise<T> {
  return instance().transaction(callback);
}

export { schema };
