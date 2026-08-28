/**
 * Excel'dagi oylik jadvallarini ilovaga ko'chirish.
 *
 *   npm run import:payroll -- --file "OYLIK 2026.xlsx" --org smartmiz --dry-run
 *   npm run import:payroll -- --file "OYLIK 2026.xlsx" --org smartmiz
 *
 * `--dry-run` hech narsa yozmaydi, faqat nima bo'lishini ko'rsatadi.
 * Excel fayli o'zgartirilmaydi.
 *
 * Kutiladigan tuzilma (ustunlar NOMI bo'yicha topiladi, o'rni muhim emas):
 *
 *   № | F.I.SH | <ushlab qolishlar…> | UMUMIY QARZ | <oylar…> | JAMI OYLIK |
 *   OLISH KERAK OYLIK | QOLGAN
 *
 * Xodim turi JAMI OYLIK ustunidan aniqlanadi: formula bo'lsa — foizli
 * (summa oy ustunlaridan yig'iladi), qo'lda yozilgan son bo'lsa — fiksli.
 */

import { pathToFileURL } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { db } from '../src/db';
import {
  deductionTypes,
  employees,
  organizations,
  payrollDeductions,
  payrollEarnings,
  payrollLines,
  payrollPayments,
  payrolls,
} from '../src/db/schema';
import { getConfig } from '../src/server/services/config';
import { parseAmountToMinor } from '../src/shared/money';
import { readWorkbook } from './xlsx';
import type { Cell, Sheet } from './xlsx';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const dryRun = process.argv.includes('--dry-run');

const MONTHS = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
];

/** «AVGUST», «Iyul», «avgust 2026» — hammasidan oy raqamini topadi. */
export function monthNumber(input: string): number | null {
  const normalized = input.trim().toLowerCase().replace(/['\u2018\u2019`]/g, '');
  for (const [index, name] of MONTHS.entries()) {
    if (normalized === name || normalized.startsWith(`${name} `)) return index + 1;
  }
  const short: Record<string, number> = { yanv: 1, fev: 2, apr: 4, sen: 9, okt: 10, noy: 11, dek: 12 };
  for (const [prefix, number] of Object.entries(short)) {
    if (normalized.startsWith(prefix)) return number;
  }
  return null;
}

const periodOf = (year: number, month: number): string => `${year}-${String(month).padStart(2, '0')}`;

function text(cell: Cell | undefined): string {
  const value = cell?.value;
  return value === null || value === undefined ? '' : String(value).trim();
}

function numberOf(cell: Cell | undefined): number {
  const value = cell?.value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

const toMinor = (cell: Cell | undefined, currency: string): number =>
  parseAmountToMinor(String(numberOf(cell)), currency);

export interface RowPlan {
  name: string;
  /** Formula bo'lsa foizli, qo'lda yozilgan son bo'lsa fiksli. */
  percent: boolean;
  totalMinor: number;
  deductions: { name: string; amountMinor: number }[];
  earnings: { period: string; amountMinor: number }[];
  paidMinor: number;
}

export interface SheetPlan {
  sheetName: string;
  period: string;
  deductionNames: string[];
  rows: RowPlan[];
  /** Hisob-kitob varaqdagi natija bilan mos kelmagan satrlar. */
  mismatches: string[];
}

function findHeader(sheet: Sheet): { row: number; columns: Map<string, number> } | null {
  for (const [index, row] of sheet.rows.entries()) {
    if (!row) continue;
    if (!row.some((cell) => text(cell).toUpperCase().replace(/\./g, '') === 'FISH')) continue;
    const columns = new Map<string, number>();
    row.forEach((cell, column) => {
      const label = text(cell).toUpperCase().replace(/\./g, '');
      if (label !== '') columns.set(label, column);
    });
    return { row: index, columns };
  }
  return null;
}

/**
 * To'langan summa «QOLGAN» ustunidan chiqariladi: u `=K12-8062000`
 * ko'rinishida yozilgan, ya'ni ayiriluvchi — haqiqatda berilgan pul.
 */
function paidOf(cell: Cell | undefined, currency: string): number {
  if (!cell?.formula) return 0;
  const match = /^\s*[A-Z]+\d+\s*-\s*([\d\s.,]+)\s*$/.exec(cell.formula);
  return match ? parseAmountToMinor(match[1]!.replace(/\s/g, ''), currency) : 0;
}

export function planSheet(sheet: Sheet, year: number, currency: string): SheetPlan | null {
  const header = findHeader(sheet);
  const sheetMonth = monthNumber(sheet.name);
  if (!header || sheetMonth === null) return null;

  // Ustunlar nomining BOSHLANISHI bo'yicha topiladi: varaqlarda bir xil
  // ustun goh «UMUMIY QARZ», goh «UMUMIY QARZDOR» deb yozilgan.
  const column = (prefix: string): number | undefined => {
    for (const [label, index] of header.columns) {
      if (label.startsWith(prefix)) return index;
    }
    return undefined;
  };

  const nameColumn = column('FISH')!;
  const debtColumn = column('UMUMIY QARZ');
  const totalColumn = column('JAMI OYLIK');
  const payableColumn = column('OLISH KERAK');
  const remainingColumn = column('QOLGAN');
  if (debtColumn === undefined || totalColumn === undefined) return null;

  const period = periodOf(year, sheetMonth);
  const headerRow = sheet.rows[header.row]!;

  // Ism bilan «UMUMIY QARZ» orasidagi hamma narsa — ushlab qolish ustuni.
  const deductionColumns: { index: number; name: string }[] = [];
  for (let column = nameColumn + 1; column < debtColumn; column += 1) {
    const label = text(headerRow[column]);
    if (label !== '') deductionColumns.push({ index: column, name: label });
  }

  // «UMUMIY QARZ» bilan «JAMI OYLIK» orasidagilar — oy ustunlari.
  const monthColumns: { index: number; period: string }[] = [];
  for (let column = debtColumn + 1; column < totalColumn; column += 1) {
    const month = monthNumber(text(headerRow[column]));
    if (month === null) continue;
    // Sarlavhadagi oy varaq oyidan keyin bo'lsa — u o'tgan yilniki
    // (yanvar varag'idagi «DEKABR» kabi).
    monthColumns.push({ index: column, period: periodOf(month > sheetMonth ? year - 1 : year, month) });
  }

  const rows: RowPlan[] = [];
  const mismatches: string[] = [];

  for (let index = header.row + 1; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index];
    if (!row) continue;
    const name = text(row[nameColumn]);
    if (name === '' || name.toUpperCase() === 'JAMI') continue;

    const totalCell = row[totalColumn];
    const totalMinor = toMinor(totalCell, currency);
    const percent = totalCell?.hasFormula === true;

    const deductions = deductionColumns
      .map((column) => ({ name: column.name, amountMinor: toMinor(row[column.index], currency) }))
      .filter((item) => item.amountMinor !== 0);

    let earnings = monthColumns
      .map((column) => ({ period: column.period, amountMinor: toMinor(row[column.index], currency) }))
      .filter((item) => item.amountMinor !== 0);

    // Fiksli xodimda oy ustunlari bo'sh, summa to'g'ridan-to'g'ri yozilgan.
    const earned = earnings.reduce((sum, item) => sum + item.amountMinor, 0);
    if (earned !== totalMinor) {
      if (percent && earned !== 0) {
        mismatches.push(`${sheet.name} · ${name}: oylar yig‘indisi ${earned}, «jami oylik» ${totalMinor}`);
      }
      earnings = totalMinor === 0 ? [] : [{ period, amountMinor: totalMinor }];
    }

    // Varaqdagi «OLISH KERAK OYLIK» bilan solishtiramiz — mos kelmasa
    // ko'chirishda nimadir noto'g'ri o'qilgan.
    const deducted = deductions.reduce((sum, item) => sum + item.amountMinor, 0);
    if (payableColumn !== undefined) {
      const expected = toMinor(row[payableColumn], currency);
      if (expected !== totalMinor - deducted) {
        mismatches.push(
          `${sheet.name} · ${name}: olish kerak ${totalMinor - deducted}, jadvalda ${expected}`,
        );
      }
    }

    const paidMinor = remainingColumn === undefined ? 0 : paidOf(row[remainingColumn], currency);
    rows.push({ name, percent, totalMinor, deductions, earnings, paidMinor });
  }

  return {
    sheetName: sheet.name,
    period,
    deductionNames: deductionColumns.map((column) => column.name),
    rows,
    mismatches,
  };
}

// ---------------------------------------------------------------------------
// Ko'chirish
// ---------------------------------------------------------------------------

/** Bir nomdagi xodim bir necha varaqda uchraydi — turi eng so'nggisidan olinadi. */
export interface StaffPlan {
  name: string;
  percent: boolean;
  baseSalaryMinor: number;
  sortOrder: number;
}

export function collectStaff(plans: readonly SheetPlan[]): StaffPlan[] {
  const staff = new Map<string, StaffPlan>();
  let order = 0;

  // Varaqlar eskidan yangiga qarab yuriladi. Xodim FIKSLI hisoblanadi, agar
  // bironta varaqda «jami oylik» qo'lda yozilgan bo'lsa — o'qituvchinikida u
  // har doim formula. Oxirgi varaqqa qarash yaramaydi: to'ldirilmagan oyda
  // formulalar hammada turadi va hamma foizli bo'lib ko'rinadi.
  for (const plan of [...plans].sort((a, b) => a.period.localeCompare(b.period))) {
    for (const row of plan.rows) {
      const existing = staff.get(row.name);
      const typed = !row.percent && row.totalMinor !== 0;
      staff.set(row.name, {
        name: row.name,
        percent: typed ? false : (existing?.percent ?? row.percent),
        // Fiksli stavka — eng so'nggi qo'lda yozilgan summa.
        baseSalaryMinor: typed ? row.totalMinor : (existing?.baseSalaryMinor ?? 0),
        sortOrder: existing?.sortOrder ?? (order += 10),
      });
    }
  }
  return [...staff.values()].sort((a, b) => a.sortOrder - b.sortOrder);
}

async function main(): Promise<void> {
  const file = arg('file');
  const org = arg('org');
  if (!file || !org) {
    console.error('Foydalanish: npm run import:payroll -- --file <fayl.xlsx> --org <slug|id> [--year 2026] [--dry-run]');
    process.exit(1);
  }

  const found = await db
    .select()
    .from(organizations)
    .where(eq(organizations.slug, org))
    .limit(1);
  const organization =
    found[0] ?? (await db.select().from(organizations).where(eq(organizations.id, org)).limit(1))[0];
  if (!organization) {
    console.error(`«${org}» tashkiloti topilmadi`);
    process.exit(1);
  }

  const config = await getConfig(organization.id);
  const currency = config.baseCurrency;
  const year = Number(arg('year')) || new Date().getFullYear();

  const sheets = readWorkbook(file);
  const plans = sheets
    .map((sheet) => planSheet(sheet, year, currency))
    .filter((plan): plan is SheetPlan => plan !== null);

  if (plans.length === 0) {
    console.error('Hech qaysi varaqda «F.I.SH» ustuni topilmadi — fayl tuzilmasi boshqacha.');
    process.exit(1);
  }

  const staff = collectStaff(plans);
  const typeNames = [...new Set(plans.flatMap((plan) => plan.deductionNames))];
  const mismatches = plans.flatMap((plan) => plan.mismatches);

  console.log(`Tashkilot : ${organization.name} (${currency})`);
  console.log(`Fayl      : ${file}`);
  console.log(`Varaqlar  : ${plans.map((plan) => `${plan.sheetName}→${plan.period}`).join(', ')}`);
  console.log(`Xodimlar  : ${staff.length} ta (${staff.filter((s) => s.percent).length} foizli, ${staff.filter((s) => !s.percent).length} fiksli)`);
  console.log(`Ushlab qolish turlari: ${typeNames.join(', ')}`);
  for (const plan of plans) {
    const paid = plan.rows.filter((row) => row.paidMinor !== 0).length;
    console.log(`  ${plan.period}: ${plan.rows.length} satr, ${paid} to‘lov`);
  }

  if (mismatches.length > 0) {
    console.log(`\n⚠ ${mismatches.length} ta nomuvofiqlik (varaqdagi natija bilan mos kelmadi):`);
    for (const line of mismatches.slice(0, 30)) console.log(`   ${line}`);
    if (mismatches.length > 30) console.log(`   … yana ${mismatches.length - 30} ta`);
    console.log('   Bu satrlar baribir ko‘chiriladi — raqamlar Excel\u2019dagidek yoziladi.');
  } else {
    console.log('\n✔ Barcha satrlar varaqdagi «olish kerak oylik» bilan mos keldi.');
  }

  if (dryRun) {
    console.log('\n--dry-run: hech narsa yozilmadi.');
    return;
  }

  await write(organization.id, plans, staff, typeNames);
  console.log('\n✔ Ko‘chirildi.');
}

/** Mavjud yozuvni topadi yoki yangisini qo'shadi — skript qayta ishga tushsa takrorlamaydi. */
async function ensure<T extends { id: string }>(
  rows: readonly T[],
  match: (row: T) => boolean,
  insert: () => Promise<T | undefined>,
): Promise<string> {
  const existing = rows.find(match);
  if (existing) return existing.id;
  const created = await insert();
  if (!created) throw new Error('Yozuvni qo‘shib bo‘lmadi');
  return created.id;
}

async function write(
  organizationId: string,
  plans: readonly SheetPlan[],
  staff: readonly StaffPlan[],
  typeNames: readonly string[],
): Promise<void> {
  const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

  // -- Xodimlar --------------------------------------------------------------
  const existingStaff = await db.select().from(employees).where(eq(employees.organizationId, organizationId));
  const staffId = new Map<string, string>();
  for (const person of staff) {
    const id = await ensure(
      existingStaff,
      (row) => same(row.name, person.name),
      async () =>
        (
          await db
            .insert(employees)
            .values({
              organizationId,
              name: person.name,
              kind: person.percent ? 'percent' : 'fixed',
              baseSalaryMinor: person.baseSalaryMinor,
              sortOrder: person.sortOrder,
            })
            .returning()
        )[0],
    );
    staffId.set(person.name, id);
  }

  // -- Ushlab qolish turlari -------------------------------------------------
  const existingTypes = await db
    .select()
    .from(deductionTypes)
    .where(eq(deductionTypes.organizationId, organizationId));
  const typeId = new Map<string, string>();
  for (const [index, name] of typeNames.entries()) {
    const id = await ensure(
      existingTypes,
      (row) => same(row.name, name),
      async () =>
        (
          await db
            .insert(deductionTypes)
            .values({ organizationId, name, sortOrder: (index + 1) * 10 })
            .returning()
        )[0],
    );
    typeId.set(name, id);
  }

  // -- Oylik jadvallari ------------------------------------------------------
  for (const plan of [...plans].sort((a, b) => a.period.localeCompare(b.period))) {
    const already = await db
      .select({ id: payrolls.id })
      .from(payrolls)
      .where(and(eq(payrolls.organizationId, organizationId), eq(payrolls.period, plan.period)))
      .limit(1);
    if (already.length > 0) {
      console.log(`  ${plan.period}: allaqachon bor — o‘tkazib yuborildi`);
      continue;
    }

    const payroll = (
      await db
        .insert(payrolls)
        .values({ organizationId, period: plan.period, status: 'closed', note: `Excel: ${plan.sheetName}` })
        .returning()
    )[0]!;

    for (const [index, row] of plan.rows.entries()) {
      const employeeId = staffId.get(row.name);
      if (!employeeId) continue;

      const line = (
        await db
          .insert(payrollLines)
          .values({ payrollId: payroll.id, employeeId, sortOrder: (index + 1) * 10 })
          .returning()
      )[0]!;

      if (row.earnings.length > 0) {
        await db.insert(payrollEarnings).values(
          row.earnings.map((item) => ({
            lineId: line.id,
            period: item.period,
            kind: 'salary',
            amountMinor: item.amountMinor,
          })),
        );
      }

      if (row.deductions.length > 0) {
        await db.insert(payrollDeductions).values(
          row.deductions.map((item) => ({
            lineId: line.id,
            deductionTypeId: typeId.get(item.name)!,
            amountMinor: item.amountMinor,
          })),
        );
      }

      // Eski to'lovlar tarixiy: kassadan chiqim yozuvi YARATILMAYDI, chunki
      // o'sha pul allaqachon harakat qilgan va yozuvlarda bo'lishi mumkin.
      if (row.paidMinor !== 0) {
        await db.insert(payrollPayments).values({
          lineId: line.id,
          date: endOfMonth(plan.period),
          amountMinor: row.paidMinor,
          note: `Excel: ${plan.sheetName}`,
        });
      }
    }

    console.log(`  ${plan.period}: ${plan.rows.length} satr yozildi`);
  }
}

/** `2026-06` → `2026-06-30`. */
function endOfMonth(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  return `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;
}

// Faqat to'g'ridan-to'g'ri ishga tushirilganda bajariladi — tahlil
// funksiyalari testdan ham chaqirilishi kerak.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
