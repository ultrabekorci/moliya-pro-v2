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
import { readWorkbook } from './xlsx';
import { collectStaff, planSheet } from '../src/server/import/payroll';
import type { SheetPlan, StaffPlan } from '../src/server/import/payroll';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const dryRun = process.argv.includes('--dry-run');

// ---------------------------------------------------------------------------
// Ko'chirish
// ---------------------------------------------------------------------------

/** Bir nomdagi xodim bir necha varaqda uchraydi — turi eng so'nggisidan olinadi. */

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
