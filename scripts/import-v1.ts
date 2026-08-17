/**
 * Google Sheets asosidagi eski versiyadan ma'lumot ko'chirish.
 *
 * Google Sheets'da har bir varaqni alohida CSV qilib yuklab oling
 * (Fayl → Yuklab olish → Vergul bilan ajratilgan qiymatlar), so'ng:
 *
 *   npm run import:v1 -- --data data.csv --transactions kirim-chiqim.csv --dry-run
 *   npm run import:v1 -- --data data.csv --transactions kirim-chiqim.csv --users users.csv
 *
 * `--dry-run` hech narsa yozmaydi, faqat nima bo'lishini hisoblab beradi.
 * Eski fayllar o'zgartirilmaydi.
 */

import { readFile } from 'node:fs/promises';
import { db } from '../src/db';
import {
  accounts,
  categories,
  firms,
  organizationMembers,
  organizations,
  points,
  transactions,
  users,
} from '../src/db/schema';
import { hashPassword } from '../src/server/password';
import { getConfig } from '../src/server/services/config';
import { isIsoDate, toIsoDate } from '../src/shared/dates';
import { convertMinor, parseAmountToMinor } from '../src/shared/money';
import { sanitizePermissions } from '../src/shared/permissions';
import { asc, eq, sql } from 'drizzle-orm';

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Qo'shtirnoq ichidagi vergul va ko'chirish belgilarini to'g'ri o'qiydigan oddiy parser. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const source = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];

    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char ?? '';
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function cell(row: string[] | undefined, index: number): string {
  return (row?.[index] ?? '').trim();
}

function num(value: string): number {
  const parsed = Number(value.replace(/[\s ,]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Eski izohdagi «(Aslida: $500 @ 12500)» yozuvidan asl valyuta summasini ajratadi. */
export function extractOriginalAmount(note: string): number {
  const match = /Aslida:\s*\$?\s*([\d.,\s]+)/i.exec(note);
  if (!match?.[1]) return 0;
  const value = Number(match[1].replace(/[\s,]/g, ''));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Eski to'lov turi nomiga qarab valyutani taxmin qiladi. */
export function guessCurrency(name: string, baseCurrency: string): string {
  const upper = name.toUpperCase();
  if (upper.includes('DOLLAR') || upper.includes('USD') || upper.includes('$')) return 'USD';
  if (upper.includes('EVRO') || upper.includes('EUR')) return 'EUR';
  return baseCurrency;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

interface Options {
  dataFile?: string;
  transactionsFile?: string;
  usersFile?: string;
  /** Ma'lumot qaysi tashkilotga tushishi (`organizations.slug`). */
  orgSlug?: string;
  dryRun: boolean;
  timeZone: string;
}

interface Report {
  firms: number;
  accounts: number;
  points: number;
  categories: number;
  users: number;
  transactions: number;
  skipped: string[];
  warnings: string[];
}

// v1 da kodga qotirib yozilgan "e'tiborga olinmaydigan" nuqtalar ro'yxati.
const LEGACY_EXCLUDED = ['DONIYOR AKA', 'BOSHQA', 'DIREKTOR', 'KASSA'];

function parseArgs(argv: string[]): Options {
  const options: Options = { dryRun: false, timeZone: process.env.APP_TIMEZONE || 'UTC' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--data') options.dataFile = argv[++i];
    else if (arg === '--transactions') options.transactionsFile = argv[++i];
    else if (arg === '--users') options.usersFile = argv[++i];
    else if (arg === '--timezone') options.timeZone = argv[++i] ?? options.timeZone;
    else if (arg === '--org') options.orgSlug = argv[++i];
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options.transactionsFile) {
    console.error('Kamida --transactions <fayl.csv> ko‘rsating. Yordam uchun scripts/import-v1.ts ga qarang.');
    process.exit(1);
  }

  // Ma'lumot qaysi tashkilotga tushishi aniq bo'lishi shart.
  const orgRows = await db.select().from(organizations).orderBy(asc(organizations.createdAt));
  const organization = options.orgSlug ? orgRows.find((row) => row.slug === options.orgSlug) : orgRows[0];
  if (!organization) {
    console.error(
      options.orgSlug
        ? `«${options.orgSlug}» tashkiloti topilmadi.`
        : 'Bazada tashkilot yo‘q. Avval ilovada ro‘yxatdan o‘tib tashkilot oching, so‘ng --org <slug> bilan qayta urining.',
    );
    process.exit(1);
  }
  if (orgRows.length > 1 && !options.orgSlug) {
    console.error(
      `Bazada bir nechta tashkilot bor. Qaysi biriga import qilishni --org <slug> bilan ko‘rsating. ` +
        `Mavjud: ${orgRows.map((row) => row.slug).join(', ')}`,
    );
    process.exit(1);
  }

  const organizationId = organization.id;
  const config = await getConfig(organizationId);
  const baseCurrency = config.baseCurrency;
  const report: Report = {
    firms: 0,
    accounts: 0,
    points: 0,
    categories: 0,
    users: 0,
    transactions: 0,
    skipped: [],
    warnings: [],
  };

  const existing = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(transactions)
    .where(eq(transactions.organizationId, organizationId));
  if (!options.dryRun && (existing[0]?.total ?? 0) > 0) {
    console.error(`«${organization.name}» tashkilotida yozuvlar bor. Takroriy import to‘xtatildi.`);
    process.exit(1);
  }

  // --- Katalog ------------------------------------------------------------
  const firmNames = new Set<string>();
  const pointNames = new Set<string>();
  const accountNames = new Set<string>(['Naqd', 'P2P', 'Bank', 'Dollar']);
  const categoryNames = new Set<string>(['Savdo tushumi']);

  if (options.dataFile) {
    const rows = parseCsv(await readFile(options.dataFile, 'utf8')).slice(1);
    for (const row of rows) {
      if (cell(row, 0)) firmNames.add(cell(row, 0));
      if (cell(row, 1)) pointNames.add(cell(row, 1));
      if (cell(row, 2)) accountNames.add(cell(row, 2));
      if (cell(row, 3)) categoryNames.add(cell(row, 3));
    }
  }

  const firmName = Array.from(firmNames)[0] ?? 'Asosiy firma';
  let defaultFirmId = '';

  if (!options.dryRun) {
    const inserted = await db.insert(firms).values({ organizationId, name: firmName, sortOrder: 10 }).returning({ id: firms.id });
    defaultFirmId = inserted[0]!.id;
  }
  report.firms = 1;

  const accountIdByName = new Map<string, { id: string; currency: string }>();
  let order = 0;
  for (const name of accountNames) {
    order += 10;
    const currency = guessCurrency(name, baseCurrency);
    let id = `dry-${name}`;
    if (!options.dryRun) {
      const inserted = await db.insert(accounts).values({ organizationId, name, currency, sortOrder: order }).returning({ id: accounts.id });
      id = inserted[0]!.id;
    }
    accountIdByName.set(name.toUpperCase(), { id, currency });
    report.accounts += 1;
  }

  const pointIdByName = new Map<string, string>();
  order = 0;
  for (const name of pointNames) {
    order += 10;
    const excludeFromRevenue = LEGACY_EXCLUDED.some((bad) => name.toUpperCase().includes(bad));
    let id = `dry-${name}`;
    if (!options.dryRun) {
      const inserted = await db
        .insert(points)
        .values({ organizationId, name, firmId: defaultFirmId, excludeFromRevenue, sortOrder: order })
        .returning({ id: points.id });
      id = inserted[0]!.id;
    }
    pointIdByName.set(name.toUpperCase(), id);
    report.points += 1;
  }
  if (pointNames.size > 0) {
    report.warnings.push(
      'Barcha savdo nuqtalari bitta firmaga bog‘landi. Sozlamalar → Savdo nuqtalari bo‘limidan ' +
        'ularni kerakli firmalarga taqsimlang.',
    );
  }

  const categoryIdByName = new Map<string, string>();
  order = 0;
  for (const name of categoryNames) {
    order += 10;
    const kind = name.toUpperCase() === 'SAVDO TUSHUMI' ? 'income' : 'expense';
    let id = `dry-${name}`;
    if (!options.dryRun) {
      const inserted = await db
        .insert(categories)
        .values({ organizationId, name, kind, sortOrder: order })
        .returning({ id: categories.id });
      id = inserted[0]!.id;
    }
    categoryIdByName.set(name.toUpperCase(), id);
    report.categories += 1;
  }

  // --- Xodimlar -----------------------------------------------------------
  if (options.usersFile) {
    const rows = parseCsv(await readFile(options.usersFile, 'utf8')).slice(1);
    for (const row of rows) {
      const login = cell(row, 0).toLowerCase();
      const password = cell(row, 1);
      if (login === '' || password === '') {
        if (login !== '') report.skipped.push(`Foydalanuvchi «${login}»: paroli bo‘sh`);
        continue;
      }

      let permissions = {};
      const raw = cell(row, 4);
      if (raw !== '') {
        try {
          permissions = sanitizePermissions(JSON.parse(raw));
        } catch {
          report.warnings.push(`«${login}» huquqlari o‘qilmadi — rol standartiga qaytarildi.`);
        }
      }

      if (!options.dryRun) {
        // Hisob tashkilotdan mustaqil, rol va huquqlar esa a'zolikda saqlanadi.
        const inserted = await db
          .insert(users)
          .values({
            login,
            displayName: login,
            passwordHash: await hashPassword(password),
          })
          .returning({ id: users.id });

        await db.insert(organizationMembers).values({
          organizationId,
          userId: inserted[0]!.id,
          role: cell(row, 2).toLowerCase() === 'admin' ? 'admin' : 'operator',
          status: cell(row, 3).toLowerCase() === 'inactive' ? 'blocked' : 'active',
          permissions,
        });
      }
      report.users += 1;
    }
    if (report.users > 0) {
      report.warnings.push(
        'Eski parollar ochiq matnda saqlangan edi. Import paytida ular xeshlanadi, lekin barcha ' +
          'xodimlarga parolni almashtirishni tavsiya qiling.',
      );
    }
  }

  // --- Tranzaksiyalar -----------------------------------------------------
  const rows = parseCsv(await readFile(options.transactionsFile, 'utf8')).slice(1);
  const records: Array<typeof transactions.$inferInsert> = [];

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const date = toIsoDate(cell(row, 0), options.timeZone);
    if (!date || !isIsoDate(date)) {
      if (row.some((value) => value.trim() !== '')) report.skipped.push(`${rowNumber}-qator: sana o‘qilmadi`);
      return;
    }

    const pointName = cell(row, 2);
    const categoryName = cell(row, 3);
    const paymentName = cell(row, 4);
    const kirim = num(cell(row, 5));
    const chiqim = num(cell(row, 6));
    const note = cell(row, 7);
    const batchId = crypto.randomUUID();

    const base = { organizationId, batchId, date, note };
    const isTransfer = categoryName === "O'tkazma" || categoryName === 'Transfer';

    if (isTransfer) {
      let sourceName = cell(row, 9);
      let destName = cell(row, 10);
      if ((sourceName === '' || destName === '') && paymentName.includes('->')) {
        const parts = paymentName.split('->');
        sourceName = (parts[0] ?? '').trim();
        destName = (parts[1] ?? '').trim();
      }

      const source = accountIdByName.get(sourceName.toUpperCase());
      const dest = accountIdByName.get(destName.toUpperCase());
      if (!source || !dest) {
        report.skipped.push(`${rowNumber}-qator: o‘tkazma hisoblari topilmadi (${sourceName} → ${destName})`);
        return;
      }

      const outMinor = parseAmountToMinor(chiqim, source.currency);
      const inMinor = parseAmountToMinor(kirim, dest.currency);
      if (outMinor <= 0 || inMinor <= 0) {
        report.skipped.push(`${rowNumber}-qator: o‘tkazma summasi noto‘g‘ri`);
        return;
      }

      records.push({
        ...base,
        kind: 'transfer',
        accountId: source.id,
        amountMinor: outMinor,
        currency: source.currency,
        counterAccountId: dest.id,
        counterAmountMinor: inMinor,
        counterCurrency: dest.currency,
        fxRate: 1,
        baseAmountMinor: source.currency === baseCurrency ? outMinor : 0,
      });
      return;
    }

    const account = accountIdByName.get(paymentName.toUpperCase());
    if (!account) {
      report.skipped.push(`${rowNumber}-qator: «${paymentName}» hisobi topilmadi`);
      return;
    }

    const pointId = pointIdByName.get(pointName.toUpperCase()) ?? null;
    const categoryId = categoryIdByName.get(categoryName.toUpperCase()) ?? null;

    if (kirim > 0) {
      const amountMinor = parseAmountToMinor(kirim, account.currency);
      records.push({
        ...base,
        kind: 'income',
        firmId: pointId ? defaultFirmId : null,
        pointId,
        categoryId,
        accountId: account.id,
        amountMinor,
        currency: account.currency,
        fxRate: 1,
        baseAmountMinor: account.currency === baseCurrency ? amountMinor : 0,
      });
      return;
    }

    if (chiqim > 0) {
      let amountMinor: number;
      let fxRate = 1;
      let baseAmountMinor: number;

      if (account.currency !== baseCurrency) {
        // Eski valyutadagi chiqimlar hisobot valyutasiga o'girib saqlangan edi;
        // asl summa 10-ustunda yoki izohda «Aslida: $X» ko'rinishida bo'lishi mumkin.
        const original = num(cell(row, 9)) > 0 ? num(cell(row, 9)) : extractOriginalAmount(note);
        if (original <= 0) {
          report.skipped.push(`${rowNumber}-qator: valyutadagi chiqimning asl summasi topilmadi — qo‘lda kiriting`);
          return;
        }
        amountMinor = parseAmountToMinor(original, account.currency);
        baseAmountMinor = parseAmountToMinor(chiqim, baseCurrency);
        fxRate = chiqim / original;
      } else {
        amountMinor = parseAmountToMinor(chiqim, account.currency);
        baseAmountMinor = amountMinor;
      }

      records.push({
        ...base,
        kind: 'expense',
        firmId: pointId ? defaultFirmId : null,
        pointId,
        categoryId,
        accountId: account.id,
        amountMinor,
        currency: account.currency,
        fxRate,
        baseAmountMinor,
      });
      return;
    }

    report.skipped.push(`${rowNumber}-qator: summa nol`);
  });

  for (const record of records) {
    if (record.baseAmountMinor === 0 && record.currency !== baseCurrency && record.fxRate && record.fxRate > 0) {
      record.baseAmountMinor = convertMinor(record.amountMinor, record.currency, baseCurrency, record.fxRate);
    }
  }

  report.transactions = records.length;
  if (!options.dryRun && records.length > 0) {
    // Katta importni bo'laklab yozamiz.
    for (let i = 0; i < records.length; i += 500) {
      await db.insert(transactions).values(records.slice(i, i + 500));
    }
  }

  if (report.skipped.length > 25) {
    const extra = report.skipped.length - 25;
    report.skipped = report.skipped.slice(0, 25);
    report.skipped.push(`…va yana ${extra} ta qator`);
  }

  console.log(JSON.stringify({ dryRun: options.dryRun, ...report }, null, 2));
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
