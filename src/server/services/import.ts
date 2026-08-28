/**
 * Fayldan import — ilova ichidan, buyruq satrisiz.
 *
 * Ikki bosqichli: avval `preview` faylni o'qib nima bo'lishini aytadi va
 * ilovada YO'Q ma'lumotnoma yozuvlarini sanab beradi, so'ng foydalanuvchi
 * tasdiqlagan yozuvlar bilan `apply` chaqiriladi.
 *
 * Ikki bosqich ataylab: fayldagi nomdagi kichik xato (ortiqcha bo'shliq,
 * boshqacha yozilish) jimgina yangi xodim yoki yangi kategoriya yaratib
 * yuborsa, buni keyin topish va tuzatish juda qiyin bo'lardi.
 */

import { eq } from 'drizzle-orm';
import { db, transactional } from '@/db';
import {
  deductionTypes,
  employees,
  payrollDeductions,
  payrollEarnings,
  payrollLines,
  payrollPayments,
  payrolls,
} from '@/db/schema';
import { AppError } from '@/shared/api';
import type {
  ImportApplyInput,
  ImportFileInput,
  ImportPreview,
  ImportResult,
  ImportTemplate,
  MissingReference,
  ReferenceKind,
} from '@/shared/api';
import { readSheets } from '../import/source';
import { collectStaff, planSheet } from '../import/payroll';
import type { SheetPlan } from '../import/payroll';
import { getConfig } from './config';
import type { Actor } from './audit';

const MAX_BYTES = 8 * 1024 * 1024;

const key = (name: string): string => name.trim().toLowerCase();

function decode(input: ImportFileInput): Buffer {
  const data = Buffer.from(input.fileBase64, 'base64');
  if (data.length === 0) throw new AppError('VALIDATION', 'Fayl bo‘sh');
  if (data.length > MAX_BYTES) throw new AppError('VALIDATION', 'Fayl 8 MB dan katta');
  return data;
}

/** Oylik varaqlarini o'qiydi va rejasini qaytaradi. */
async function readPayroll(
  organizationId: string,
  input: ImportFileInput,
): Promise<{ plans: SheetPlan[]; currency: string }> {
  const config = await getConfig(organizationId);
  const year = Number(input.year) || new Date().getFullYear();
  const sheets = readSheets(input.fileName, decode(input));

  const plans = sheets
    .map((sheet) => planSheet(sheet, year, config.baseCurrency))
    .filter((plan): plan is SheetPlan => plan !== null);

  if (plans.length === 0) {
    throw new AppError(
      'VALIDATION',
      'Hech qaysi varaqda «F.I.SH» ustuni topilmadi. Shablonni yuklab olib, ustun nomlarini solishtiring.',
    );
  }
  return { plans, currency: config.baseCurrency };
}

export async function preview(organizationId: string, input: ImportFileInput): Promise<ImportPreview> {
  if (input.kind === 'payroll') return previewPayroll(organizationId, input);
  throw new AppError('VALIDATION', 'Bu turdagi import hali qo‘shilmagan');
}

async function previewPayroll(organizationId: string, input: ImportFileInput): Promise<ImportPreview> {
  const { plans } = await readPayroll(organizationId, input);
  const staff = collectStaff(plans);
  const typeNames = [...new Set(plans.flatMap((plan) => plan.deductionNames))];

  const [existingStaff, existingTypes, existingPayrolls] = await Promise.all([
    db.select().from(employees).where(eq(employees.organizationId, organizationId)),
    db.select().from(deductionTypes).where(eq(deductionTypes.organizationId, organizationId)),
    db.select({ period: payrolls.period }).from(payrolls).where(eq(payrolls.organizationId, organizationId)),
  ]);

  const haveStaff = new Set(existingStaff.map((row) => key(row.name)));
  const haveTypes = new Set(existingTypes.map((row) => key(row.name)));
  const havePeriods = new Set(existingPayrolls.map((row) => row.period));

  const missing: MissingReference[] = [];
  for (const person of staff) {
    if (haveStaff.has(key(person.name))) continue;
    const count = plans.filter((plan) => plan.rows.some((row) => key(row.name) === key(person.name))).length;
    missing.push({
      kind: 'employee',
      name: person.name,
      count,
      hint: person.percent ? 'foizli' : 'fiksli',
    });
  }
  for (const name of typeNames) {
    if (haveTypes.has(key(name))) continue;
    missing.push({ kind: 'deductionType', name, count: plans.length });
  }

  const fresh = plans.filter((plan) => !havePeriods.has(plan.period));
  const skipped = plans.filter((plan) => havePeriods.has(plan.period));

  const warnings = plans.flatMap((plan) => plan.mismatches);
  if (skipped.length > 0) {
    warnings.unshift(
      `${skipped.map((plan) => plan.period).join(', ')} — bu oylar allaqachon bor, ular o‘tkazib yuboriladi.`,
    );
  }

  const rows = fresh.reduce((sum, plan) => sum + plan.rows.length, 0);
  const payments = fresh.reduce(
    (sum, plan) => sum + plan.rows.filter((row) => row.paidMinor !== 0).length,
    0,
  );

  return {
    kind: 'payroll',
    fileName: input.fileName,
    summary: [
      { label: 'Oylar', value: fresh.length === 0 ? 'yangi oy yo‘q' : fresh.map((p) => p.period).join(', ') },
      { label: 'Satrlar', value: String(rows) },
      { label: 'Xodimlar', value: `${staff.length} ta (${missing.filter((m) => m.kind === 'employee').length} tasi yangi)` },
      { label: 'To‘lovlar', value: String(payments) },
    ],
    missing,
    warnings,
    errors: fresh.length === 0 ? ['Faylda yangi oy yo‘q — hammasi allaqachon import qilingan.'] : [],
  };
}

// ---------------------------------------------------------------------------
// Qo'llash
// ---------------------------------------------------------------------------

export async function apply(
  organizationId: string,
  input: ImportApplyInput,
  actor: Actor,
): Promise<ImportResult> {
  if (input.kind === 'payroll') return applyPayroll(organizationId, input, actor);
  throw new AppError('VALIDATION', 'Bu turdagi import hali qo‘shilmagan');
}

/** Foydalanuvchi tasdiqlagan nomlar to'plami. */
function approved(input: ImportApplyInput, kind: ReferenceKind): Set<string> {
  return new Set((input.create ?? []).filter((item) => item.kind === kind).map((item) => key(item.name)));
}

async function applyPayroll(
  organizationId: string,
  input: ImportApplyInput,
  actor: Actor,
): Promise<ImportResult> {
  const { plans } = await readPayroll(organizationId, input);
  const staff = collectStaff(plans);
  const typeNames = [...new Set(plans.flatMap((plan) => plan.deductionNames))];

  const okStaff = approved(input, 'employee');
  const okTypes = approved(input, 'deductionType');
  const created: ImportResult['created'] = [];
  const warnings: string[] = [];

  // -- Xodimlar --------------------------------------------------------------
  const existingStaff = await db.select().from(employees).where(eq(employees.organizationId, organizationId));
  const staffId = new Map(existingStaff.map((row) => [key(row.name), row.id]));
  let newStaff = 0;

  for (const person of staff) {
    if (staffId.has(key(person.name))) continue;
    if (!okStaff.has(key(person.name))) {
      warnings.push(`«${person.name}» qo‘shilmadi — satrlari o‘tkazib yuborildi.`);
      continue;
    }
    const inserted = await db
      .insert(employees)
      .values({
        organizationId,
        name: person.name,
        kind: person.percent ? 'percent' : 'fixed',
        baseSalaryMinor: person.baseSalaryMinor,
        sortOrder: person.sortOrder,
      })
      .returning();
    const row = inserted[0];
    if (row) {
      staffId.set(key(row.name), row.id);
      newStaff += 1;
    }
  }
  if (newStaff > 0) created.push({ label: 'Xodim', count: newStaff });

  // -- Ushlab qolish turlari -------------------------------------------------
  const existingTypes = await db
    .select()
    .from(deductionTypes)
    .where(eq(deductionTypes.organizationId, organizationId));
  const typeId = new Map(existingTypes.map((row) => [key(row.name), row.id]));
  let newTypes = 0;

  for (const [index, name] of typeNames.entries()) {
    if (typeId.has(key(name))) continue;
    if (!okTypes.has(key(name))) {
      warnings.push(`«${name}» ushlab qolish turi qo‘shilmadi — bu ustun tashlab ketiladi.`);
      continue;
    }
    const inserted = await db
      .insert(deductionTypes)
      .values({ organizationId, name, sortOrder: (index + 1) * 10 })
      .returning();
    const row = inserted[0];
    if (row) {
      typeId.set(key(row.name), row.id);
      newTypes += 1;
    }
  }
  if (newTypes > 0) created.push({ label: 'Ushlab qolish turi', count: newTypes });

  // -- Oylik jadvallari ------------------------------------------------------
  const existing = await db
    .select({ period: payrolls.period })
    .from(payrolls)
    .where(eq(payrolls.organizationId, organizationId));
  const havePeriods = new Set(existing.map((row) => row.period));

  let months = 0;
  let lines = 0;
  let payments = 0;

  for (const plan of [...plans].sort((a, b) => a.period.localeCompare(b.period))) {
    if (havePeriods.has(plan.period)) continue;

    await transactional(async (tx) => {
      const inserted = await tx
        .insert(payrolls)
        .values({
          organizationId,
          period: plan.period,
          status: 'closed',
          note: `Import: ${input.fileName} · ${plan.sheetName}`,
          createdBy: actor.id,
          updatedBy: actor.id,
        })
        .returning();
      const payroll = inserted[0];
      if (!payroll) return;
      months += 1;

      for (const [index, row] of plan.rows.entries()) {
        const employeeId = staffId.get(key(row.name));
        if (!employeeId) continue;

        const line = (
          await tx
            .insert(payrollLines)
            .values({ payrollId: payroll.id, employeeId, sortOrder: (index + 1) * 10 })
            .returning()
        )[0];
        if (!line) continue;
        lines += 1;

        if (row.earnings.length > 0) {
          await tx.insert(payrollEarnings).values(
            row.earnings.map((item) => ({
              lineId: line.id,
              period: item.period,
              kind: 'salary',
              amountMinor: item.amountMinor,
            })),
          );
        }

        const deductions = row.deductions
          .map((item) => ({ lineId: line.id, deductionTypeId: typeId.get(key(item.name)), amountMinor: item.amountMinor }))
          .filter((item): item is { lineId: string; deductionTypeId: string; amountMinor: number } =>
            item.deductionTypeId !== undefined,
          );
        if (deductions.length > 0) await tx.insert(payrollDeductions).values(deductions);

        // Eski to'lovlar tarixiy: kassadan chiqim yozuvi YARATILMAYDI, chunki
        // o'sha pul allaqachon harakat qilgan.
        if (row.paidMinor !== 0) {
          await tx.insert(payrollPayments).values({
            lineId: line.id,
            date: endOfMonth(plan.period),
            amountMinor: row.paidMinor,
            note: `Import: ${plan.sheetName}`,
            createdBy: actor.id,
          });
          payments += 1;
        }
      }
    });
  }

  return {
    created,
    imported: [
      { label: 'Oy jadvali', count: months },
      { label: 'Satr', count: lines },
      { label: 'To‘lov', count: payments },
    ],
    warnings: [...warnings, ...plans.flatMap((plan) => plan.mismatches)],
  };
}

/** `2026-06` → `2026-06-30`. */
function endOfMonth(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${period}-${String(day).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Shablon
// ---------------------------------------------------------------------------

/**
 * Bo'sh shablon. Ustun nomlari tahlilchi kutadigan nomlar bilan BIR JOYDAN
 * chiqadi, shuning uchun shablon bilan o'qigich hech qachon ajralib qolmaydi.
 */
export function template(kind: string): ImportTemplate {
  if (kind === 'payroll') {
    const columns = [
      '№',
      'F.I.SH',
      'AVANS',
      'PLASTIK',
      'BOSHQA',
      'UMUMIY QARZ',
      'IYUL',
      'AVGUST',
      'JAMI OYLIK',
      'OLISH KERAK OYLIK',
      'QOLGAN',
    ];
    const example = ['1', 'Familiya Ism', '0', '0', '0', '0', '0', '3000000', '3000000', '3000000', '0'];

    return {
      fileName: 'oylik-shablon.csv',
      content: [columns.join(';'), example.join(';')].join('\r\n'),
      notes: [
        'Faylni Excel bilan oching va to‘ldiring. `.xlsx` qilib saqlasangiz ham bo‘ladi.',
        '«F.I.SH» va «UMUMIY QARZ» orasidagi HAR QANDAY ustun ushlab qolish deb olinadi — nomini o‘zingiz qo‘yasiz.',
        '«UMUMIY QARZ» va «JAMI OYLIK» orasidagilar oy ustunlari: eski oy uchun kelgan to‘lov ham alohida ustun bo‘ladi.',
        '«JAMI OYLIK» formula bo‘lsa xodim foizli, qo‘lda yozilgan son bo‘lsa fiksli deb olinadi.',
        'Har oy uchun alohida varaq oching va varaqni oy nomi bilan atang: Yanvar, Fevral…',
      ],
    };
  }
  throw new AppError('VALIDATION', 'Bu turdagi shablon hali yo‘q');
}
