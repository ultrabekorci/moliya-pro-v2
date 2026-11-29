/**
 * Oylik (ish haqi) xizmati.
 *
 * Tuzilma Excel'dagi oylik jadvalidan olingan, lekin ikkita joyi umumlashtirilgan:
 *  - ushlab qolish turlari qotirib yozilgan ustun emas, sozlanadigan ro'yxat;
 *  - hisoblangan summa ixtiyoriy oyga tegishli bo'lishi mumkin, ya'ni eski oy
 *    uchun kelgan to'lov ham o'z qatorini oladi (Excel'da faqat ikkita ustun edi).
 *
 * To'lov belgilanganda kassadan chiqim yozuvi yaratiladi — u oddiy chiqim
 * bo'lgani uchun qoldiq va hisobotlarga o'zi tushadi. To'lov o'chirilsa,
 * o'sha yozuv ham o'chiriladi: aks holda pul ikki marta hisoblanardi.
 */

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db, transactional } from '@/db';
import {
  accounts,
  deductionTypes,
  employees,
  payrollDeductions,
  payrollEarnings,
  payrollLines,
  payrollPayments,
  payrolls,
} from '@/db/schema';
import type {
  DeductionTypeRow,
  EmployeeRow,
  PayrollLineRow,
  PayrollRow,
} from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import { assertNameAllowed } from '@/shared/names';
import type {
  DeductionType,
  Employee,
  EmployeeKind,
  MinorUnits,
  Payroll,
  PayrollLine,
  PayrollStatus,
  PayrollSummary,
} from '@/shared/types';
import { EARNING_KINDS, EMPLOYEE_KINDS, PAYROLL_STATUSES } from '@/shared/types';
import { isIsoMonth, summarize } from '@/shared/payroll';
import { minorToMajor } from '@/shared/money';
import { requireEnum, requireId, requireInt, requireIsoDate, requireString } from '@/shared/validation';
import { getConfig } from './config';
import * as transactions from './transactions';
import type { Actor } from './audit';

const NAME_MAX = 80;
const AMOUNT_MAX = Number.MAX_SAFE_INTEGER;

function toEmployee(row: EmployeeRow): Employee {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as EmployeeKind,
    baseSalaryMinor: row.baseSalaryMinor,
    active: row.active,
    sortOrder: row.sortOrder,
    note: row.note,
  };
}

function toDeductionType(row: DeductionTypeRow): DeductionType {
  return { id: row.id, name: row.name, active: row.active, sortOrder: row.sortOrder };
}

function requireMonth(value: unknown, field = 'oy'): string {
  if (!isIsoMonth(value)) throw validationError('Oy «YYYY-MM» ko‘rinishida bo‘lsin', field);
  return value;
}

/** Summa butun son va oqilona chegarada bo'lishi kerak. */
function requireAmount(value: unknown, field: string): MinorUnits {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    throw validationError('Summa butun son bo‘lishi kerak', field);
  }
  if (Math.abs(num) > AMOUNT_MAX) throw validationError('Summa juda katta', field);
  return num;
}

// ---------------------------------------------------------------------------
// Xodimlar
// ---------------------------------------------------------------------------

export async function listEmployees(organizationId: string): Promise<Employee[]> {
  const rows = await db
    .select()
    .from(employees)
    .where(eq(employees.organizationId, organizationId))
    .orderBy(asc(employees.sortOrder), asc(employees.name));
  return rows.map(toEmployee);
}

export async function saveEmployee(
  organizationId: string,
  input: {
    id?: string | null;
    name: string;
    kind: string;
    baseSalaryMinor?: number;
    active?: boolean;
    sortOrder?: number;
    note?: string;
    allowSimilar?: boolean;
  },
): Promise<Employee> {
  const name = requireString(input.name, 'nom', { min: 1, max: NAME_MAX });
  const staff = await db
    .select({ id: employees.id, name: employees.name })
    .from(employees)
    .where(eq(employees.organizationId, organizationId));
  assertNameAllowed(name, staff, input.id ?? null, 'xodim', input.allowSimilar === true);
  const kind = requireEnum<EmployeeKind>(input.kind, EMPLOYEE_KINDS, 'turi');
  // Foizli xodimda stavka yo'q — summa har oy qo'lda kiritiladi.
  const baseSalaryMinor = kind === 'fixed' ? requireAmount(input.baseSalaryMinor ?? 0, 'stavka') : 0;
  const active = input.active !== false;
  const sortOrder = requireInt(input.sortOrder ?? 0, 'tartib', 0, 100_000);
  const note = String(input.note ?? '').slice(0, 200);

  const values = { name, kind, baseSalaryMinor, active, sortOrder, note, updatedAt: new Date() };

  if (input.id) {
    const id = requireId(input.id, 'id');
    const updated = await db
      .update(employees)
      .set(values)
      .where(and(eq(employees.id, id), eq(employees.organizationId, organizationId)))
      .returning();
    const row = updated[0];
    if (!row) throw new AppError('NOT_FOUND', 'Xodim topilmadi');
    return toEmployee(row);
  }

  const inserted = await db.insert(employees).values({ organizationId, ...values }).returning();
  const row = inserted[0];
  if (!row) throw new AppError('INTERNAL', 'Xodimni saqlab bo‘lmadi');
  return toEmployee(row);
}

export async function deleteEmployee(organizationId: string, rawId: unknown): Promise<void> {
  const id = requireId(rawId, 'id');
  const used = await db
    .select({ id: payrollLines.id })
    .from(payrollLines)
    .where(eq(payrollLines.employeeId, id))
    .limit(1);
  if (used.length > 0) {
    throw new AppError('CONFLICT', 'Bu xodim oylik jadvalida ishlatilgan. O‘chirish o‘rniga nofaol qiling.');
  }
  await db.delete(employees).where(and(eq(employees.id, id), eq(employees.organizationId, organizationId)));
}

// ---------------------------------------------------------------------------
// Ushlab qolish turlari
// ---------------------------------------------------------------------------

export async function listDeductionTypes(organizationId: string): Promise<DeductionType[]> {
  const rows = await db
    .select()
    .from(deductionTypes)
    .where(eq(deductionTypes.organizationId, organizationId))
    .orderBy(asc(deductionTypes.sortOrder), asc(deductionTypes.name));
  return rows.map(toDeductionType);
}

export async function saveDeductionType(
  organizationId: string,
  input: { id?: string | null; name: string; active?: boolean; sortOrder?: number; allowSimilar?: boolean },
): Promise<DeductionType> {
  const name = requireString(input.name, 'nom', { min: 1, max: NAME_MAX });
  const types = await db
    .select({ id: deductionTypes.id, name: deductionTypes.name })
    .from(deductionTypes)
    .where(eq(deductionTypes.organizationId, organizationId));
  assertNameAllowed(name, types, input.id ?? null, 'ushlab qolish turi', input.allowSimilar === true);
  const active = input.active !== false;
  const sortOrder = requireInt(input.sortOrder ?? 0, 'tartib', 0, 100_000);
  const values = { name, active, sortOrder, updatedAt: new Date() };

  if (input.id) {
    const id = requireId(input.id, 'id');
    const updated = await db
      .update(deductionTypes)
      .set(values)
      .where(and(eq(deductionTypes.id, id), eq(deductionTypes.organizationId, organizationId)))
      .returning();
    const row = updated[0];
    if (!row) throw new AppError('NOT_FOUND', 'Tur topilmadi');
    return toDeductionType(row);
  }

  const inserted = await db.insert(deductionTypes).values({ organizationId, ...values }).returning();
  const row = inserted[0];
  if (!row) throw new AppError('INTERNAL', 'Turni saqlab bo‘lmadi');
  return toDeductionType(row);
}

export async function deleteDeductionType(organizationId: string, rawId: unknown): Promise<void> {
  const id = requireId(rawId, 'id');
  const used = await db
    .select({ id: payrollDeductions.id })
    .from(payrollDeductions)
    .where(eq(payrollDeductions.deductionTypeId, id))
    .limit(1);
  if (used.length > 0) {
    throw new AppError('CONFLICT', 'Bu tur oylik jadvalida ishlatilgan. O‘chirish o‘rniga nofaol qiling.');
  }
  await db
    .delete(deductionTypes)
    .where(and(eq(deductionTypes.id, id), eq(deductionTypes.organizationId, organizationId)));
}

// ---------------------------------------------------------------------------
// Oylik jadvali
// ---------------------------------------------------------------------------

/** Tashkilotga tegishliligini tekshirib, oylikni topadi. */
async function findPayroll(organizationId: string, payrollId: string): Promise<PayrollRow> {
  const rows = await db
    .select()
    .from(payrolls)
    .where(and(eq(payrolls.id, payrollId), eq(payrolls.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Oylik jadvali topilmadi');
  return row;
}

function assertOpen(payroll: PayrollRow): void {
  if (payroll.status === 'closed') {
    throw new AppError('CONFLICT', 'Bu oylik yopilgan. O‘zgartirish uchun avval qaytadan oching.');
  }
}

/** Satrni oylik va tashkilot bilan birga topadi. */
async function findLine(organizationId: string, lineId: string): Promise<{ line: PayrollLineRow; payroll: PayrollRow }> {
  const rows = await db
    .select({ line: payrollLines, payroll: payrolls })
    .from(payrollLines)
    .innerJoin(payrolls, eq(payrolls.id, payrollLines.payrollId))
    .where(and(eq(payrollLines.id, lineId), eq(payrolls.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Satr topilmadi');
  return row;
}

/** Bitta oylikning barcha satrlarini bog'liqlari bilan yig'adi. */
async function loadLines(payrollId: string): Promise<PayrollLine[]> {
  return (await loadLinesFor([payrollId])).get(payrollId) ?? [];
}

/**
 * Bir nechta jadvalning satrlari — jadvallar soniga qaramay o'zgarmas
 * miqdordagi (4 ta) so'rov bilan (N+1 emas).
 */
async function loadLinesFor(payrollIds: readonly string[]): Promise<Map<string, PayrollLine[]>> {
  const result = new Map<string, PayrollLine[]>();
  if (payrollIds.length === 0) return result;

  const rows = await db
    .select({ line: payrollLines, employee: employees })
    .from(payrollLines)
    .innerJoin(employees, eq(employees.id, payrollLines.employeeId))
    .where(inArray(payrollLines.payrollId, [...payrollIds]))
    .orderBy(asc(payrollLines.sortOrder), asc(employees.name));

  const ids = rows.map((row) => row.line.id);
  if (ids.length === 0) return result;

  const [earnings, deductions, payments] = await Promise.all([
    db.select().from(payrollEarnings).where(inArray(payrollEarnings.lineId, ids)).orderBy(asc(payrollEarnings.period)),
    db.select().from(payrollDeductions).where(inArray(payrollDeductions.lineId, ids)),
    db.select().from(payrollPayments).where(inArray(payrollPayments.lineId, ids)).orderBy(asc(payrollPayments.date)),
  ]);

  const group = <T extends { lineId: string }>(items: readonly T[]): Map<string, T[]> => {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const list = map.get(item.lineId);
      if (list) list.push(item);
      else map.set(item.lineId, [item]);
    }
    return map;
  };
  const earningsBy = group(earnings);
  const deductionsBy = group(deductions);
  const paymentsBy = group(payments);

  for (const { line, employee } of rows) {
    const built: PayrollLine = {
    id: line.id,
    employeeId: employee.id,
    employeeName: employee.name,
    employeeKind: employee.kind as EmployeeKind,
    note: line.note,
    sortOrder: line.sortOrder,
    earnings: (earningsBy.get(line.id) ?? [])
      .map((item) => ({
        id: item.id,
        period: item.period,
        kind: item.kind as 'salary' | 'bonus',
        amountMinor: item.amountMinor,
        note: item.note,
      })),
    deductions: (deductionsBy.get(line.id) ?? [])
      .map((item) => ({ id: item.id, deductionTypeId: item.deductionTypeId, amountMinor: item.amountMinor })),
    payments: (paymentsBy.get(line.id) ?? [])
      .map((item) => ({
        id: item.id,
        date: item.date,
        amountMinor: item.amountMinor,
        accountId: item.accountId,
        batchId: item.batchId,
        note: item.note,
      })),
    };
    const list = result.get(line.payrollId);
    if (list) list.push(built);
    else result.set(line.payrollId, [built]);
  }
  return result;
}

async function buildPayroll(organizationId: string, row: PayrollRow): Promise<Payroll> {
  const [config, types, lines] = await Promise.all([
    getConfig(organizationId),
    listDeductionTypes(organizationId),
    loadLines(row.id),
  ]);
  return assemblePayroll(row, config.baseCurrency, types, lines);
}

function assemblePayroll(
  row: PayrollRow,
  currency: string,
  types: Awaited<ReturnType<typeof listDeductionTypes>>,
  lines: PayrollLine[],
): Payroll {
  return {
    id: row.id,
    period: row.period,
    status: row.status as PayrollStatus,
    note: row.note,
    currency,
    lines,
    deductionTypes: types,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listPayrolls(organizationId: string): Promise<PayrollSummary[]> {
  const rows = await db
    .select()
    .from(payrolls)
    .where(eq(payrolls.organizationId, organizationId))
    .orderBy(sql`${payrolls.period} desc`);

  // Barcha jadvallar uchun sozlama, ushlanma turlari va satrlar BIR marta o'qiladi.
  const [config, types, linesBy] = await Promise.all([
    getConfig(organizationId),
    listDeductionTypes(organizationId),
    loadLinesFor(rows.map((row) => row.id)),
  ]);
  return rows.map((row) => summarize(assemblePayroll(row, config.baseCurrency, types, linesBy.get(row.id) ?? [])));
}

export async function getPayroll(organizationId: string, rawId: unknown): Promise<Payroll> {
  const row = await findPayroll(organizationId, requireId(rawId, 'id'));
  return buildPayroll(organizationId, row);
}

/**
 * Yangi oy jadvalini ochadi va faol xodimlarni satr qilib qo'yadi.
 * Fiksli stavkali xodimning oyligi darhol to'ldiriladi — qo'lda yozish shart emas.
 */
export async function createPayroll(organizationId: string, rawPeriod: unknown, actor: Actor): Promise<Payroll> {
  const period = requireMonth(rawPeriod, 'period');

  const existing = await db
    .select({ id: payrolls.id })
    .from(payrolls)
    .where(and(eq(payrolls.organizationId, organizationId), eq(payrolls.period, period)))
    .limit(1);
  if (existing.length > 0) throw new AppError('CONFLICT', 'Bu oy uchun jadval allaqachon ochilgan');

  const staff = (await listEmployees(organizationId)).filter((employee) => employee.active);

  const created = await transactional(async (tx) => {
    const inserted = await tx
      .insert(payrolls)
      .values({ organizationId, period, createdBy: actor.id, updatedBy: actor.id })
      .returning();
    const payroll = inserted[0];
    if (!payroll) throw new AppError('INTERNAL', 'Jadvalni ochib bo‘lmadi');

    for (const employee of staff) {
      const lines = await tx
        .insert(payrollLines)
        .values({ payrollId: payroll.id, employeeId: employee.id, sortOrder: employee.sortOrder })
        .returning();
      const line = lines[0];
      if (!line) continue;
      if (employee.kind === 'fixed' && employee.baseSalaryMinor !== 0) {
        await tx
          .insert(payrollEarnings)
          .values({ lineId: line.id, period, kind: 'salary', amountMinor: employee.baseSalaryMinor });
      }
    }
    return payroll;
  });

  return buildPayroll(organizationId, created);
}

export async function setStatus(organizationId: string, rawId: unknown, rawStatus: unknown, actor: Actor): Promise<Payroll> {
  const id = requireId(rawId, 'id');
  const status = requireEnum<PayrollStatus>(rawStatus, PAYROLL_STATUSES, 'holat');
  await findPayroll(organizationId, id);
  const updated = await db
    .update(payrolls)
    .set({ status, updatedAt: new Date(), updatedBy: actor.id })
    .where(and(eq(payrolls.id, id), eq(payrolls.organizationId, organizationId)))
    .returning();
  const row = updated[0];
  if (!row) throw new AppError('NOT_FOUND', 'Oylik jadvali topilmadi');
  return buildPayroll(organizationId, row);
}

export async function deletePayroll(organizationId: string, rawId: unknown): Promise<void> {
  const id = requireId(rawId, 'id');
  const payroll = await findPayroll(organizationId, id);
  assertOpen(payroll);

  const paid = await db
    .select({ id: payrollPayments.id })
    .from(payrollPayments)
    .innerJoin(payrollLines, eq(payrollLines.id, payrollPayments.lineId))
    .where(eq(payrollLines.payrollId, id))
    .limit(1);
  if (paid.length > 0) {
    throw new AppError('CONFLICT', 'Bu jadvalda to‘lovlar bor. Avval ularni o‘chiring.');
  }
  await db.delete(payrolls).where(and(eq(payrolls.id, id), eq(payrolls.organizationId, organizationId)));
}

// ---------------------------------------------------------------------------
// Satrni tahrirlash
// ---------------------------------------------------------------------------

export interface SaveLineInput {
  lineId: string;
  note?: string;
  earnings?: { period: string; kind?: string; amountMinor: number; note?: string }[];
  deductions?: { deductionTypeId: string; amountMinor: number }[];
}

/**
 * Satrning hisoblangan summalari va ushlab qolishlarini butunlay almashtiradi.
 *
 * Qatorlar birma-bir emas, to'plam bo'lib yoziladi: jadval tahrirlanganda
 * qaysi qator qo'shilgani/o'chirilganini klient kuzatib yurishi shart emas.
 * Nol summali qatorlar saqlanmaydi — ular jadvalni behuda shishiradi.
 */
export async function saveLine(organizationId: string, input: SaveLineInput, actor: Actor): Promise<Payroll> {
  const lineId = requireId(input.lineId, 'lineId');
  const { line, payroll } = await findLine(organizationId, lineId);
  assertOpen(payroll);

  const note = String(input.note ?? line.note).slice(0, 200);

  const earnings = (input.earnings ?? []).map((item, index) => ({
    period: requireMonth(item.period, `earnings[${index}].period`),
    kind: requireEnum(item.kind ?? 'salary', EARNING_KINDS, `earnings[${index}].kind`),
    amountMinor: requireAmount(item.amountMinor, `earnings[${index}].amountMinor`),
    note: String(item.note ?? '').slice(0, 200),
  }));

  const validTypes = new Set((await listDeductionTypes(organizationId)).map((type) => type.id));
  const byType = new Map<string, MinorUnits>();
  for (const [index, item] of (input.deductions ?? []).entries()) {
    const typeId = requireId(item.deductionTypeId, `deductions[${index}].deductionTypeId`);
    if (!validTypes.has(typeId)) throw validationError('Bunday ushlab qolish turi yo‘q', 'deductionTypeId');
    const amount = requireAmount(item.amountMinor, `deductions[${index}].amountMinor`);
    byType.set(typeId, (byType.get(typeId) ?? 0) + amount);
  }

  await transactional(async (tx) => {
    await tx.delete(payrollEarnings).where(eq(payrollEarnings.lineId, lineId));
    await tx.delete(payrollDeductions).where(eq(payrollDeductions.lineId, lineId));

    const keptEarnings = earnings.filter((item) => item.amountMinor !== 0);
    if (keptEarnings.length > 0) {
      await tx.insert(payrollEarnings).values(keptEarnings.map((item) => ({ lineId, ...item })));
    }

    const keptDeductions = Array.from(byType.entries()).filter(([, amount]) => amount !== 0);
    if (keptDeductions.length > 0) {
      await tx
        .insert(payrollDeductions)
        .values(keptDeductions.map(([deductionTypeId, amountMinor]) => ({ lineId, deductionTypeId, amountMinor })));
    }

    await tx.update(payrollLines).set({ note }).where(eq(payrollLines.id, lineId));
    await tx.update(payrolls).set({ updatedAt: new Date(), updatedBy: actor.id }).where(eq(payrolls.id, payroll.id));
  });

  return buildPayroll(organizationId, await findPayroll(organizationId, payroll.id));
}

/** Jadvalga keyinroq qo'shilgan xodim uchun satr ochadi. */
export async function addLine(organizationId: string, rawPayrollId: unknown, rawEmployeeId: unknown): Promise<Payroll> {
  const payrollId = requireId(rawPayrollId, 'payrollId');
  const employeeId = requireId(rawEmployeeId, 'employeeId');
  const payroll = await findPayroll(organizationId, payrollId);
  assertOpen(payroll);

  const staff = await db
    .select()
    .from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.organizationId, organizationId)))
    .limit(1);
  const employee = staff[0];
  if (!employee) throw new AppError('NOT_FOUND', 'Xodim topilmadi');

  const exists = await db
    .select({ id: payrollLines.id })
    .from(payrollLines)
    .where(and(eq(payrollLines.payrollId, payrollId), eq(payrollLines.employeeId, employeeId)))
    .limit(1);
  if (exists.length > 0) throw new AppError('CONFLICT', 'Bu xodim jadvalda allaqachon bor');

  await transactional(async (tx) => {
    const inserted = await tx
      .insert(payrollLines)
      .values({ payrollId, employeeId, sortOrder: employee.sortOrder })
      .returning();
    const line = inserted[0];
    if (line && employee.kind === 'fixed' && employee.baseSalaryMinor !== 0) {
      await tx
        .insert(payrollEarnings)
        .values({ lineId: line.id, period: payroll.period, kind: 'salary', amountMinor: employee.baseSalaryMinor });
    }
  });

  return buildPayroll(organizationId, payroll);
}

export async function removeLine(organizationId: string, rawLineId: unknown): Promise<Payroll> {
  const lineId = requireId(rawLineId, 'lineId');
  const { payroll } = await findLine(organizationId, lineId);
  assertOpen(payroll);

  const paid = await db
    .select({ id: payrollPayments.id })
    .from(payrollPayments)
    .where(eq(payrollPayments.lineId, lineId))
    .limit(1);
  if (paid.length > 0) throw new AppError('CONFLICT', 'Bu satrda to‘lov bor. Avval to‘lovni o‘chiring.');

  await db.delete(payrollLines).where(eq(payrollLines.id, lineId));
  return buildPayroll(organizationId, payroll);
}

// ---------------------------------------------------------------------------
// To'lov
// ---------------------------------------------------------------------------

export interface PayInput {
  lineId: string;
  date: string;
  amountMinor: number;
  /** Kassadan chiqim yozuvi yaratilsinmi. */
  postExpense?: boolean;
  accountId?: string | null;
  categoryId?: string | null;
  note?: string;
}

/**
 * To'lovni yozadi va kerak bo'lsa kassadan chiqim yozuvini yaratadi.
 *
 * Chiqim oddiy yozuv sifatida `transactions.save` orqali o'tadi — shunda
 * qoldiq, hisobot va amallar tarixi hammasi o'z-o'zidan to'g'ri bo'ladi.
 * Valyuta farqi bo'lsa rad etiladi: oylik hisobot valyutasida yuritiladi va
 * jimgina kurs qo'llash oylik jadvalini haqiqatdan ajratib yuborardi.
 */
export async function pay(organizationId: string, input: PayInput, actor: Actor): Promise<Payroll> {
  const lineId = requireId(input.lineId, 'lineId');
  const { line, payroll } = await findLine(organizationId, lineId);
  assertOpen(payroll);

  const date = requireIsoDate(input.date, 'sana');
  const amountMinor = requireAmount(input.amountMinor, 'summa');
  if (amountMinor <= 0) throw validationError('To‘lov summasi musbat bo‘lsin', 'summa');

  const note = String(input.note ?? '').slice(0, 200);
  const config = await getConfig(organizationId);

  let accountId: string | null = null;
  let account: typeof accounts.$inferSelect | null = null;

  if (input.postExpense || input.accountId) {
    // Hisob DOIM shu tashkilotniki bo'lishi shart — kassaga yozilmasa ham.
    accountId = requireId(input.accountId, 'accountId');
    const found = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.organizationId, organizationId)))
      .limit(1);
    account = found[0] ?? null;
    if (!account) throw validationError('Bunday kassa yo‘q', 'accountId');
  }

  let categoryId: string | null = null;
  let employeeName = '';
  if (input.postExpense && account) {
    if (account.currency.toUpperCase() !== config.baseCurrency.toUpperCase()) {
      throw validationError(
        `Oylik ${config.baseCurrency} da yuritiladi — ${account.currency} hisobidan to‘lash uchun avval o‘tkazma qiling`,
        'accountId',
      );
    }

    categoryId = requireId(input.categoryId, 'categoryId');
    const employee = await db
      .select({ name: employees.name })
      .from(employees)
      .where(eq(employees.id, line.employeeId))
      .limit(1);
    employeeName = employee[0]?.name ?? '';
  }

  // Chiqim yozuvi OLDINDAN tayyorlanadi (o'qishlar tranzaksiyadan tashqarida),
  // so'ng kassadagi chiqim va to'lov birga saqlanadi yoki hech biri.
  let entry: Awaited<ReturnType<typeof transactions.prepareSave>> | null = null;
  if (input.postExpense && account && categoryId) {
    entry = await transactions.prepareSave(
      {
        kind: 'expense',
        date,
        categoryId,
        accountId: account.id,
        // `save` foydalanuvchi kiritadigan matnni kutadi — minor birlikni
        // asosiy birlikka qaytaramiz, u yerda qaytadan aniq o'giriladi.
        amount: String(minorToMajor(amountMinor, account.currency)),
        note: note || `Oylik · ${employeeName} · ${payroll.period}`.trim(),
      },
      actor,
    );
  }

  const batchId = entry?.batchId ?? null;
  await transactional(async (tx) => {
    // Kassadagi chiqim va to'lov bir vaqtda jo'natiladi (pipelining).
    await Promise.all([
      entry ? entry.write(tx) : Promise.resolve(),
      tx.insert(payrollPayments).values({ lineId, date, amountMinor, accountId, batchId, note, createdBy: actor.id }),
    ]);
  });

  return buildPayroll(organizationId, payroll);
}

/** To'lovni va u yaratgan chiqim yozuvini birga o'chiradi. */
export async function deletePayment(organizationId: string, rawId: unknown, actor: Actor): Promise<Payroll> {
  const id = requireId(rawId, 'id');
  const rows = await db
    .select({ payment: payrollPayments, payroll: payrolls })
    .from(payrollPayments)
    .innerJoin(payrollLines, eq(payrollLines.id, payrollPayments.lineId))
    .innerJoin(payrolls, eq(payrolls.id, payrollLines.payrollId))
    .where(and(eq(payrollPayments.id, id), eq(payrolls.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'To‘lov topilmadi');
  assertOpen(row.payroll);

  // Ikkalasi birga o'chadi yoki hech biri: chiqim yozuvi qolib ketsa, pul
  // ikki marta hisoblanardi.
  await transactional(async (tx) => {
    const batchId = row.payment.batchId;
    await Promise.all([
      batchId ? transactions.remove(batchId, actor, tx, { missingOk: true }) : Promise.resolve(),
      tx.delete(payrollPayments).where(eq(payrollPayments.id, id)),
    ]);
  });

  return buildPayroll(organizationId, row.payroll);
}
