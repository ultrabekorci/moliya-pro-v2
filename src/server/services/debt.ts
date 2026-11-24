/**
 * Qarzlar xizmati.
 *
 * Bank krediti ham, odamdan olingan pul ham, birovga berilgan qarz ham
 * bitta jadvalda: shakli bir xil, farqi faqat yo'nalishda va foiz bor-yo'qida.
 * Kodda hech qanday bank yoki odam nomi yo'q.
 *
 * Uch qoida:
 *  1. Qoldiq SAQLANMAYDI, hisoblanadi (`debtTotals`).
 *  2. Kassaga yozish IXTIYORIY. Eski qarzni kiritganda belgilanmaydi — o'sha
 *     pul allaqachon kirim/chiqim yozuvlarida turibdi.
 *  3. Kassadagi yozuv turi yo'nalishdan kelib chiqadi: qarzimizni to'lasak
 *     pul chiqadi, bizga to'lashsa kiradi.
 */

import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, transactional } from '@/db';
import { accounts, debtPayments, debts, firms } from '@/db/schema';
import type { DebtPaymentRow, DebtRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type { DebtInput, DebtPayInput } from '@/shared/api';
import { debtTotals, summarizeDebts } from '@/shared/debt';
import { todayIso } from '@/shared/dates';
import { minorToMajor } from '@/shared/money';
import { DEBT_DIRECTIONS, DEBT_STATUSES } from '@/shared/types';
import type {
  Debt,
  DebtDirection,
  DebtPayment,
  DebtStatus,
  DebtSummary,
  DebtView,
  TransactionKind,
} from '@/shared/types';
import {
  LIMITS,
  optionalId,
  requireCurrency,
  requireEnum,
  requireId,
  requireIsoDate,
  requireString,
} from '@/shared/validation';
import * as transactions from './transactions';
import type { Actor } from './audit';

const zone = (): string => process.env.APP_TIMEZONE || 'UTC';

function toDebt(row: DebtRow): Debt {
  return {
    id: row.id,
    direction: row.direction as DebtDirection,
    counterparty: row.counterparty,
    name: row.name,
    contractNumber: row.contractNumber,
    firmId: row.firmId,
    currency: row.currency,
    principalMinor: row.principalMinor,
    termMonths: row.termMonths,
    startDate: row.startDate,
    dueDate: row.dueDate,
    monthlyPlanMinor: row.monthlyPlanMinor,
    status: row.status as DebtStatus,
    note: row.note,
    sortOrder: row.sortOrder,
  };
}

function toPayment(row: DebtPaymentRow): DebtPayment {
  return {
    id: row.id,
    debtId: row.debtId,
    date: row.date,
    principalMinor: row.principalMinor,
    interestMinor: row.interestMinor,
    penaltyMinor: row.penaltyMinor,
    batchId: row.batchId,
    note: row.note,
  };
}

export async function list(organizationId: string): Promise<DebtSummary> {
  const rows = await db
    .select()
    .from(debts)
    .where(eq(debts.organizationId, organizationId))
    .orderBy(asc(debts.sortOrder), asc(debts.name));

  const ids = rows.map((row) => row.id);
  const payments =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(debtPayments)
          .where(inArray(debtPayments.debtId, ids))
          .orderBy(asc(debtPayments.date));

  const byDebt = new Map<string, DebtPayment[]>();
  for (const row of payments) {
    const own = byDebt.get(row.debtId) ?? [];
    own.push(toPayment(row));
    byDebt.set(row.debtId, own);
  }

  const today = todayIso(zone());
  const views: DebtView[] = rows.map((row) => {
    const debt = toDebt(row);
    const own = byDebt.get(row.id) ?? [];
    return { ...debt, payments: own, totals: debtTotals(debt, own, today) };
  });

  return { debts: views, ...summarizeDebts(views) };
}

/**
 * Bitta summaning eng katta qiymati (minor birlikda). Yig'indilar ham
 * `Number.MAX_SAFE_INTEGER` (~9e15) dan oshmasligi uchun zaxira bilan.
 */
const MAX_MINOR = 100_000_000_000_000;

async function requireDebt(organizationId: string, id: string): Promise<DebtRow> {
  const rows = await db
    .select()
    .from(debts)
    .where(and(eq(debts.id, id), eq(debts.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Qarz topilmadi');
  return row;
}

/** To'lov kassaga yozilsa qaysi turdagi yozuv ochilishi — huquq tekshiruvi uchun. */
export async function paymentKind(organizationId: string, id: unknown): Promise<TransactionKind> {
  const debt = await requireDebt(organizationId, requireId(id, 'debtId'));
  return debt.direction === 'receivable' ? 'income' : 'expense';
}

export async function save(organizationId: string, input: DebtInput, actor: Actor): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const currency = requireCurrency(input.currency);
  const startDate = requireIsoDate(input.startDate, 'boshlanish sanasi');
  const status = requireEnum(input.status ?? 'active', DEBT_STATUSES, 'status');
  const direction = requireEnum(input.direction ?? 'payable', DEBT_DIRECTIONS, 'direction');
  const id = input.id ? requireId(input.id, 'id') : null;

  const principalMinor = Math.round(Number(input.principalMinor));
  if (!Number.isFinite(principalMinor) || principalMinor <= 0) {
    throw validationError('Summa noldan katta bo‘lsin', 'principalMinor');
  }
  if (principalMinor > MAX_MINOR) throw validationError('Summa juda katta', 'principalMinor');
  const termMonths = Math.max(0, Math.trunc(Number(input.termMonths) || 0));
  const monthlyPlanMinor = Math.min(MAX_MINOR, Math.max(0, Math.round(Number(input.monthlyPlanMinor) || 0)));
  const dueDate =
    input.dueDate === undefined || input.dueDate === null || input.dueDate === ''
      ? null
      : requireIsoDate(input.dueDate, 'qaytarish sanasi');

  // Firma ixtiyoriy: qarz birorta firmaga tegishli bo'lmasligi mumkin.
  const firmId = optionalId(input.firmId, 'firma');
  if (firmId) {
    const found = await db
      .select({ id: firms.id })
      .from(firms)
      .where(and(eq(firms.id, firmId), eq(firms.organizationId, organizationId)))
      .limit(1);
    if (found.length === 0) throw validationError('Bunday firma yo‘q', 'firmId');
  }

  const values = {
    direction,
    counterparty: String(input.counterparty ?? '').trim().slice(0, 100),
    name,
    contractNumber: String(input.contractNumber ?? '').trim().slice(0, 100),
    firmId,
    currency,
    principalMinor,
    termMonths,
    startDate,
    dueDate,
    monthlyPlanMinor,
    status,
    note: String(input.note ?? '').trim().slice(0, 500),
    ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
  };

  if (id) {
    await requireDebt(organizationId, id);
    await db
      .update(debts)
      .set({ ...values, updatedAt: new Date(), updatedBy: actor.id })
      .where(and(eq(debts.id, id), eq(debts.organizationId, organizationId)));
    return { id };
  }

  const inserted = await db
    .insert(debts)
    .values({ ...values, organizationId, createdBy: actor.id, updatedBy: actor.id })
    .returning({ id: debts.id });
  return { id: inserted[0]!.id };
}

export async function remove(organizationId: string, id: string): Promise<{ name: string }> {
  const current = await requireDebt(organizationId, requireId(id, 'id'));
  // To'lovlar `cascade` bilan ketadi, lekin kassadagi yozuvlar qoladi:
  // ular mustaqil moliyaviy hujjat.
  await db.delete(debts).where(and(eq(debts.id, id), eq(debts.organizationId, organizationId)));
  return { name: current.name };
}

/**
 * To'lov qo'shadi.
 *
 * `postExpense` bo'lsa kassada yozuv ochiladi va uning turi YO'NALISHDAN
 * kelib chiqadi: qarzimizni to'lasak chiqim, bizga to'lashsa kirim.
 * Foydalanuvchi turini o'zi tanlamaydi — u yerda adashish oson va natijasi
 * qoldiqni buzadi.
 */
export async function pay(
  organizationId: string,
  input: DebtPayInput,
  actor: Actor,
  /** Kassaga yozilsa — o'sha turdagi yozuvga huquqni tekshiradi (yozishdan oldin). */
  authorize?: (kind: TransactionKind) => void,
): Promise<{ id: string }> {
  const debtId = requireId(input.debtId, 'debtId');
  const accountId = input.postExpense ? requireId(input.accountId, 'accountId') : null;
  // Qarz va hisob bir vaqtda o'qiladi.
  const [debt, foundAccounts] = await Promise.all([
    requireDebt(organizationId, debtId),
    accountId
      ? db
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, accountId), eq(accounts.organizationId, organizationId)))
          .limit(1)
      : Promise.resolve([]),
  ]);
  if (input.postExpense) authorize?.(debt.direction === 'receivable' ? 'income' : 'expense');
  const date = requireIsoDate(input.date, 'sana');

  const part = (value: unknown, field: string): number => {
    const minor = Math.round(Number(value ?? 0));
    if (!Number.isFinite(minor) || minor < 0) throw validationError('Summa manfiy bo‘lmasin', field);
    if (minor > MAX_MINOR) throw validationError('Summa juda katta', field);
    return minor;
  };
  const principalMinor = part(input.principalMinor, 'principalMinor');
  const interestMinor = part(input.interestMinor, 'interestMinor');
  const penaltyMinor = part(input.penaltyMinor, 'penaltyMinor');
  const totalMinor = principalMinor + interestMinor + penaltyMinor;
  if (totalMinor <= 0) throw validationError('Kamida bitta summani kiriting', 'principalMinor');

  if (totalMinor > MAX_MINOR) throw validationError('Summa juda katta', 'principalMinor');

  const note = String(input.note ?? '').trim().slice(0, 200);

  let account: typeof accounts.$inferSelect | null = null;
  if (input.postExpense) {
    account = foundAccounts[0] ?? null;
    if (!account) throw validationError('Bunday hisob yo‘q', 'accountId');
    if (account.currency.toUpperCase() !== debt.currency.toUpperCase()) {
      throw validationError(
        `Qarz ${debt.currency} da — ${account.currency} hisobidan o‘tkazish uchun avval konvertatsiya qiling`,
        'accountId',
      );
    }

  }

  // Kassadagi yozuv OLDINDAN tekshirib tayyorlanadi (o'qishlar tranzaksiyadan
  // tashqarida), so'ng yozuv va to'lov birga saqlanadi yoki hech biri: yarmi
  // qolib ketsa qoldiq va qarz hisobi bir-biriga mos kelmay qoladi.
  let entry: Awaited<ReturnType<typeof transactions.prepareSave>> | null = null;
  if (account) {
    const accountId = account.id;
    const income = debt.direction === 'receivable';
    entry = await transactions.prepareSave(
      {
        kind: income ? 'income' : 'expense',
        date,
        // Kirimda kategoriya shart emas — u savdo nuqtasi bilan yuritiladi.
        ...(income
          ? { entries: [{ accountId, amount: String(minorToMajor(totalMinor, account.currency)) }] }
          : {
              categoryId: requireId(input.categoryId, 'categoryId'),
              accountId,
              amount: String(minorToMajor(totalMinor, account.currency)),
            }),
        note: note || `Qarz · ${debt.counterparty || debt.name}`,
      },
      actor,
    );
  }

  const batchId = entry?.batchId ?? null;
  return transactional(async (tx) => {
    // Kassadagi yozuv va to'lov bir vaqtda jo'natiladi (pipelining).
    const [, inserted] = await Promise.all([
      entry ? entry.write(tx) : Promise.resolve(),
      tx
        .insert(debtPayments)
        .values({ debtId, date, principalMinor, interestMinor, penaltyMinor, batchId, note, createdBy: actor.id })
        .returning({ id: debtPayments.id }),
    ]);
    return { id: inserted[0]!.id };
  });
}

/** To'lovni o'chiradi. Kassadagi yozuv ham birga o'chadi. */
export async function deletePayment(organizationId: string, id: string, actor: Actor): Promise<void> {
  const paymentId = requireId(id, 'id');
  const rows = await db
    .select({ payment: debtPayments, debt: debts })
    .from(debtPayments)
    .innerJoin(debts, eq(debts.id, debtPayments.debtId))
    .where(and(eq(debtPayments.id, paymentId), eq(debts.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'To‘lov topilmadi');

  // Ikkalasi birga o'chadi yoki hech biri: yarmi qolib ketsa qoldiq buziladi.
  await transactional(async (tx) => {
    const batchId = row.payment.batchId;
    await Promise.all([
      // Yozuv allaqachon qo'lda o'chirilgan bo'lishi mumkin — bu xato emas.
      batchId ? transactions.remove(batchId, actor, tx, { missingOk: true }) : Promise.resolve(),
      tx.delete(debtPayments).where(eq(debtPayments.id, paymentId)),
    ]);
  });
}
