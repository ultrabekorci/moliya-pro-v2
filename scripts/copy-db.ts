/**
 * Bir PostgreSQL bazadan boshqasiga to'liq ko'chirish (masalan Neon → Supabase).
 *
 *   npm run db:copy              — maqsad baza bo'sh bo'lishi shart
 *   npm run db:copy -- --truncate — maqsaddagi bor ma'lumotni o'chirib, qaytadan yozadi
 *
 * Ulanishlar `.env.migrate.local` faylidan (yoki muhitdan) olinadi:
 *   SOURCE_DATABASE_URL — eski baza (Neon), pooler'siz manzil afzal
 *   TARGET_DATABASE_URL — yangi baza (Supabase), «Session pooler» yoki «Direct»
 *
 * Qadamlar:
 *  1. Maqsadga migratsiyalar qo'llanadi (sxema repozitoriydagidek bo'ladi).
 *  2. Jadvallar tashqi kalitlar tartibida `COPY` bilan oqim qilib ko'chiriladi —
 *     ma'lumot matn ko'rinishida o'tadi, ya'ni turlar (jsonb, bigint, sana)
 *     o'zgarmaydi. Hammasi BITTA tranzaksiyada: xato bo'lsa maqsad bo'sh qoladi.
 *  3. Har bir jadvalda qatorlar soni solishtiriladi.
 *
 * Manba bazaga faqat O'QISH uchun ulaniladi — u o'zgarmaydi.
 */

import { existsSync, readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { normalizeConnectionString } from '../src/db';

type Sql = ReturnType<typeof postgres>;

const ENV_FILE = '.env.migrate.local';
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const truncate = process.argv.includes('--truncate');

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

/**
 * Neon'ning `-pooler` manzili (PgBouncer) uzoq `COPY` oqimida ulanishni jimgina
 * uzib qo'yishi mumkin — skript esa javob kutib qotib qoladi. Manba uchun
 * to'g'ridan-to'g'ri hostga o'tamiz: u faqat `-pooler` qismi bilan farq qiladi.
 */
function withoutNeonPooler(url: string): string {
  try {
    const parsed = new URL(url);
    if (!/\.neon\.tech$/i.test(parsed.hostname) || !parsed.hostname.includes('-pooler.')) return url;
    parsed.hostname = parsed.hostname.replace('-pooler.', '.');
    console.log("ℹ Manba uchun Neon pooler'siz manzili ishlatiladi.");
    return parsed.toString();
  } catch {
    return url;
  }
}

function openClient(url: string): Sql {
  return postgres(url, { max: 1, prepare: false, connect_timeout: 30, onnotice: () => undefined });
}

function connect(name: string, options: { direct?: boolean } = {}): { sql: Sql; host: string; url: string } {
  const raw = process.env[name];
  if (!raw) fail(`${name} berilmagan. ${ENV_FILE} fayliga yoki muhitga qo'shing.`);
  const normalized = normalizeConnectionString(raw);
  const url = options.direct ? withoutNeonPooler(normalized) : normalized;
  let host = '?';
  try {
    const parsed = new URL(url);
    host = `${parsed.hostname}:${parsed.port || '5432'}`;
  } catch {
    // Xatoni drayver aytadi.
  }
  const sql = openClient(url);
  return { sql, host, url };
}

/** Javob kelmasa shuncha kutib, xato bilan to'xtaydi (aks holda skript abadiy qotadi). */
const STALL_MS = 60_000;

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label}: ${STALL_MS / 1000} soniya javob yo'q — ulanish uzilgan`)),
      STALL_MS,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Oqimni ko'chiradi; `STALL_MS` davomida birorta bayt o'tmasa — to'xtatadi. Baytlar sonini qaytaradi. */
async function copyStream(
  readable: NodeJS.ReadableStream,
  writable: NodeJS.WritableStream,
  label: string,
): Promise<number> {
  let bytes = 0;
  let last = Date.now();
  const meter = new PassThrough();
  meter.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    last = Date.now();
  });
  const guard = setInterval(() => {
    if (Date.now() - last > STALL_MS) {
      meter.destroy(new Error(`${label}: ${STALL_MS / 1000} soniya ma'lumot kelmadi — ulanish uzilgan`));
    }
  }, 5_000);
  try {
    await pipeline(readable, meter, writable);
  } finally {
    clearInterval(guard);
  }
  return bytes;
}

/** Identifikatorni SQL uchun qo'shtirnoqqa oladi. */
const q = (id: string): string => `"${id.replace(/"/g, '""')}"`;

async function listTables(sql: Sql): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`
    select tablename as name from pg_tables where schemaname = 'public' order by tablename`;
  return rows.map((row) => row.name);
}

async function listColumns(sql: Sql, table: string): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`
    select column_name as name from information_schema.columns
    where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER'
    order by ordinal_position`;
  return rows.map((row) => row.name);
}

interface ForeignKey {
  table: string;
  column: string;
  ref: string;
}

async function listForeignKeys(sql: Sql): Promise<ForeignKey[]> {
  return sql<ForeignKey[]>`
    select t.relname as "table", a.attname as "column", r.relname as ref
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_class r on r.oid = c.confrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and n.nspname = 'public'`;
}

/** Ota jadvallar avval keladigan tartib (o'ziga havola hisobga olinmaydi). */
function orderByDependencies(tables: string[], keys: ForeignKey[]): string[] {
  const deps = new Map(tables.map((table) => [table, new Set<string>()]));
  for (const key of keys) {
    if (key.table !== key.ref && deps.has(key.table) && deps.has(key.ref)) deps.get(key.table)!.add(key.ref);
  }

  const ordered: string[] = [];
  const done = new Set<string>();
  while (ordered.length < tables.length) {
    const ready = tables.filter((table) => !done.has(table) && [...deps.get(table)!].every((dep) => done.has(dep)));
    if (ready.length === 0) {
      fail(`Jadvallar orasida aylanma bog'liqlik bor: ${tables.filter((t) => !done.has(t)).join(', ')}`);
    }
    for (const table of ready) {
      ordered.push(table);
      done.add(table);
    }
  }
  return ordered;
}

async function countRows(sql: Sql, table: string): Promise<number> {
  const rows = await sql.unsafe<{ total: number }[]>(`select count(*)::int as total from public.${q(table)}`);
  return rows[0]?.total ?? 0;
}

/**
 * Manbadan o'qish so'rovi. O'ziga havola qiluvchi jadvalda (masalan
 * `accounts.settles_into_id`) qator ota qatordan keyin kelishi kerak, aks
 * holda tashqi kalit buziladi — shuning uchun chuqurlik bo'yicha tartiblanadi.
 */
function selectFor(table: string, columns: string[], selfColumn: string | undefined): string {
  const list = columns.map((column) => `x.${q(column)}`).join(', ');
  if (!selfColumn || !columns.includes('id')) return `select ${list} from public.${q(table)} x`;

  const self = q(selfColumn);
  return (
    `with recursive d as (` +
    `select id, 0 as depth from public.${q(table)} where ${self} is null ` +
    `union all select c.id, d.depth + 1 from public.${q(table)} c join d on c.${self} = d.id` +
    `) select ${list} from public.${q(table)} x join d on d.id = x.id order by d.depth`
  );
}

async function main(): Promise<void> {
  const source = connect('SOURCE_DATABASE_URL', { direct: true });
  const target = connect('TARGET_DATABASE_URL');
  if (source.url === target.url) fail('Manba va maqsad bir xil baza.');

  console.log(`Manba:  ${source.host}`);
  console.log(`Maqsad: ${target.host}`);

  try {
    // 1. Sxema.
    await migrate(drizzle(target.sql), { migrationsFolder: './drizzle' });
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: unknown[] };
    console.log(`✔ Maqsadga migratsiyalar qo'llandi (${journal.entries.length} ta)`);

    const [targetTables, sourceTables, keys] = await Promise.all([
      listTables(target.sql),
      listTables(source.sql),
      listForeignKeys(target.sql),
    ]);
    const sourceSet = new Set(sourceTables);

    // 2. Maqsad bo'shmi.
    const filled: string[] = [];
    for (const table of targetTables) {
      if ((await countRows(target.sql, table)) > 0) filled.push(table);
    }
    if (filled.length > 0 && !truncate) {
      fail(
        `Maqsad bazada ma'lumot bor (${filled.join(', ')}). ` +
          `Ustidan yozish uchun «npm run db:copy -- --truncate» ni ishlating.`,
      );
    }

    // 3. Ustunlar mosligi: maqsaddagi har bir ustun manbada ham bo'lishi kerak.
    const plan: { table: string; columns: string[] }[] = [];
    for (const table of orderByDependencies(targetTables, keys)) {
      if (!sourceSet.has(table)) {
        console.warn(`⚠ ${table}: manbada yo'q — o'tkazib yuborildi`);
        continue;
      }
      const [targetColumns, sourceColumns] = await Promise.all([
        listColumns(target.sql, table),
        listColumns(source.sql, table),
      ]);
      const missing = targetColumns.filter((column) => !sourceColumns.includes(column));
      if (missing.length > 0) {
        fail(
          `${table}: manbada ${missing.join(', ')} ustun(lar)i yo'q. Manba bazaga ham ` +
            `migratsiyalarni qo'llang (eski DATABASE_URL bilan «npm run db:migrate»).`,
        );
      }
      const extra = sourceColumns.filter((column) => !targetColumns.includes(column));
      if (extra.length > 0) console.warn(`⚠ ${table}: manbadagi ${extra.join(', ')} ko'chirilmaydi`);
      plan.push({ table, columns: targetColumns });
    }

    const selfRefs = new Map(keys.filter((key) => key.table === key.ref).map((key) => [key.table, key.column]));

    // 4. Ko'chirish — bitta tranzaksiyada.
    await target.sql.begin(async (tx) => {
      if (truncate && targetTables.length > 0) {
        await tx.unsafe(`truncate table ${targetTables.map((t) => `public.${q(t)}`).join(', ')} cascade`);
      }
      for (const { table, columns } of plan) {
        const select = selectFor(table, columns, selfRefs.get(table));
        const started = Date.now();
        process.stdout.write(`  · ${table} … `);
        // Har bir jadval manbadan YANGI ulanish orqali o'qiladi: bitta ulanishda
        // ketma-ket ko'p `COPY ... TO STDOUT` qilinganda Neon (postgres.js bilan)
        // o'n nechanchi so'rovda javob bermay qolishi kuzatildi.
        const reader = openClient(source.url);
        try {
          const readable = await withTimeout(
            reader.unsafe(`copy (${select}) to stdout`).readable(),
            `${table} (manba)`,
          );
          const writable = await withTimeout(
            tx.unsafe(`copy public.${q(table)} (${columns.map(q).join(', ')}) from stdin`).writable(),
            `${table} (maqsad)`,
          );
          const bytes = await copyStream(readable, writable, table);
          process.stdout.write(`${Math.round(bytes / 1024)} KB, ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
        } finally {
          await reader.end({ timeout: 5 });
        }
      }
    });

    // 5. Tekshiruv.
    let mismatch = 0;
    console.log('\nJadval                     manba   maqsad');
    for (const { table } of plan) {
      const [a, b] = await Promise.all([countRows(source.sql, table), countRows(target.sql, table)]);
      const mark = a === b ? '✔' : '✖';
      if (a !== b) mismatch += 1;
      console.log(`${mark} ${table.padEnd(24)} ${String(a).padStart(7)} ${String(b).padStart(8)}`);
    }

    if (mismatch > 0) {
      fail(
        `${mismatch} ta jadvalda son mos kelmadi. Ko'chirish paytida eski bazaga yozilgan bo'lishi ` +
          `mumkin — saytni to'xtatib, «--truncate» bilan qayta ishga tushiring.`,
      );
    }
    console.log('\n✔ Ko‘chirish tugadi. Endi Vercel’dagi DATABASE_URL ni yangi bazaga almashtiring.');
  } finally {
    await Promise.all([source.sql.end({ timeout: 5 }), target.sql.end({ timeout: 5 })]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
