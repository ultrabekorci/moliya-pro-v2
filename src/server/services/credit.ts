/**
 * Kreditlar xizmati.
 *
 * Kodda hech qanday bank yoki kredit nomi yo'q — hammasi tashkilotning o'z
 * ma'lumoti. Ikki qoida muhim:
 *
 *  1. Qolgan qarz SAQLANMAYDI, hisoblanadi (`creditTotals`). Ikki joyda ikki
 *     xil raqam paydo bo'lishining oldi shunday olinadi.
 *  2. Kassadan chiqim IXTIYORIY. Ilovada kiritilgan to'lovda «kassadan
 *     chiqim yozilsin» belgilanadi va oddiy chiqim yozuvi ochiladi. Import
 *     qilingan eski to'lovlar esa chiqim yaratmaydi — o'sha pul allaqachon
 *     harakat qilgan va kirim/chiqim yozuvlarida turibdi.
 */

import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, creditPayments, credits, firms } from '@/db/schema';
import type { CreditPaymentRow, CreditRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type { CreditInput, CreditPayInput } from '@/shared/api';
import { creditTotals, summarizeCredits } from '@/shared/credit';
import { todayIso } from '@/shared/dates';
import { minorToMajor } from '@/shared/money';
import { CREDIT_STATUSES } from '@/shared/types';
import type { Credit, CreditPayment, CreditStatus, CreditSummary, CreditView } from '@/shared/types';
import {
  LIMITS,
  optionalId,
  requireCurrency,
  requireEnum,
  requireId,
  requireIsoDate,
  requireString,
} from '@/shared/validation';
import { getConfig } from './config';
import * as transactions from './transactions';
import type { Actor } from './audit';

const zone = (): string => process.env.APP_TIMEZONE || 'UTC';

function toCredit(row: CreditRow): Credit {
  return {
    id: row.id,
    name: row.name,
    contractNumber: row.contractNumber,
    lender: row.lender,
    firmId: row.firmId,
    currency: row.currency,
    principalMinor: row.principalMinor,
    termMonths: row.termMonths,
    startDate: row.startDate,
    status: row.status as CreditStatus,
    note: row.note,
    sortOrder: row.sortOrder,
  };
}

function toPayment(row: CreditPaymentRow): CreditPayment {
  return {
    id: row.id,
    creditId: row.creditId,
    date: row.date,
    principalMinor: row.principalMinor,
    interestMinor: row.interestMinor,
    penaltyMinor: row.penaltyMinor,
    batchId: row.batchId,
    note: row.note,
  };
}

export async function list(organizationId: string): Promise<CreditSummary> {
  const rows = await db
    .select()
    .from(credits)
    .where(eq(credits.organizationId, organizationId))
    .orderBy(asc(credits.sortOrder), asc(credits.name));

  const ids = rows.map((row) => row.id);
  const payments =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(creditPayments)
          .where(inArray(creditPayments.creditId, ids))
          .orderBy(asc(creditPayments.date));

  const byCredit = new Map<string, CreditPayment[]>();
  for (const row of payments) {
    const list = byCredit.get(row.creditId) ?? [];
    list.push(toPayment(row));
    byCredit.set(row.creditId, list);
  }

  const today = todayIso(zone());
  const views: CreditView[] = rows.map((row) => {
    const credit = toCredit(row);
    const own = byCredit.get(row.id) ?? [];
    return { ...credit, payments: own, totals: creditTotals(credit, own, today) };
  });

  return { credits: views, ...summarizeCredits(views) };
}

async function requireCredit(organizationId: string, id: string): Promise<CreditRow> {
  const rows = await db
    .select()
    .from(credits)
    .where(and(eq(credits.id, id), eq(credits.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Kredit topilmadi');
  return row;
}

export async function save(organizationId: string, input: CreditInput, actor: Actor): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const currency = requireCurrency(input.currency);
  const startDate = requireIsoDate(input.startDate, 'boshlanish sanasi');
  const status = requireEnum(input.status ?? 'active', CREDIT_STATUSES, 'status');
  const id = input.id ? requireId(input.id, 'id') : null;

  const principalMinor = Math.round(Number(input.principalMinor));
  if (!Number.isFinite(principalMinor) || principalMinor <= 0) {
    throw validationError('Kredit summasi noldan katta bo‘lsin', 'principalMinor');
  }
  const termMonths = Math.max(0, Math.trunc(Number(input.termMonths) || 0));

  // Firma ixtiyoriy: kredit birorta firmaga tegishli bo'lmasligi mumkin.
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
    name,
    contractNumber: String(input.contractNumber ?? '').trim().slice(0, 100),
    lender: String(input.lender ?? '').trim().slice(0, 100),
    firmId,
    currency,
    principalMinor,
    termMonths,
    startDate,
    status,
    note: String(input.note ?? '').trim().slice(0, 500),
    ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
  };

  if (id) {
    await requireCredit(organizationId, id);
    await db
      .update(credits)
      .set({ ...values, updatedAt: new Date(), updatedBy: actor.id })
      .where(and(eq(credits.id, id), eq(credits.organizationId, organizationId)));
    return { id };
  }

  const inserted = await db
    .insert(credits)
    .values({ ...values, organizationId, createdBy: actor.id, updatedBy: actor.id })
    .returning({ id: credits.id });
  return { id: inserted[0]!.id };
}

export async function remove(organizationId: string, id: string): Promise<{ name: string }> {
  const current = await requireCredit(organizationId, requireId(id, 'id'));
  // To'lovlar `cascade` bilan ketadi, lekin kassadagi chiqim yozuvlari
  // qoladi: ular mustaqil moliyaviy hujjat, kredit bilan birga o'chmaydi.
  await db.delete(credits).where(and(eq(credits.id, id), eq(credits.organizationId, organizationId)));
  return { name: current.name };
}

/**
 * To'lov qo'shadi. `postExpense` bo'lsa kassadan chiqim yozuvi ham ochiladi.
 *
 * Chiqim `transactions.save` orqali o'tadi — shunda qoldiq, hisobot va
 * amallar tarixi o'z-o'zidan to'g'ri bo'ladi.
 */
export async function pay(organizationId: string, input: CreditPayInput, actor: Actor): Promise<{ id: string }> {
  const creditId = requireId(input.creditId, 'creditId');
  const credit = await requireCredit(organizationId, creditId);
  const date = requireIsoDate(input.date, 'sana');

  const part = (value: unknown, field: string): number => {
    const minor = Math.round(Number(value ?? 0));
    if (!Number.isFinite(minor) || minor < 0) throw validationError('Summa manfiy bo‘lmasin', field);
    return minor;
  };
  const principalMinor = part(input.principalMinor, 'principalMinor');
  const interestMinor = part(input.interestMinor, 'interestMinor');
  const penaltyMinor = part(input.penaltyMinor, 'penaltyMinor');
  const totalMinor = principalMinor + interestMinor + penaltyMinor;
  if (totalMinor <= 0) throw validationError('Kamida bitta summani kiriting', 'principalMinor');

  const note = String(input.note ?? '').trim().slice(0, 200);
  let batchId: string | null = null;

  if (input.postExpense) {
    const accountId = requireId(input.accountId, 'accountId');
    const found = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.organizationId, organizationId)))
      .limit(1);
    const account = found[0];
    if (!account) throw validationError('Bunday hisob yo‘q', 'accountId');
    if (account.currency.toUpperCase() !== credit.currency.toUpperCase()) {
      throw validationError(
        `Kredit ${credit.currency} da — ${account.currency} hisobidan to‘lash uchun avval o‘tkazma qiling`,
        'accountId',
      );
    }

    const saved = await transactions.save(
      {
        kind: 'expense',
        date,
        categoryId: requireId(input.categoryId, 'categoryId'),
        accountId,
        // `save` foydalanuvchi kiritadigan matnni kutadi.
        amount: String(minorToMajor(totalMinor, account.currency)),
        note: note || `Kredit · ${credit.name}`,
      },
      actor,
    );
    batchId = saved.batchId;
  }

  const inserted = await db
    .insert(creditPayments)
    .values({ creditId, date, principalMinor, interestMinor, penaltyMinor, batchId, note, createdBy: actor.id })
    .returning({ id: creditPayments.id });
  return { id: inserted[0]!.id };
}

/** To'lovni o'chiradi. Kassadagi chiqim yozuvi ham birga o'chadi. */
export async function deletePayment(organizationId: string, id: string, actor: Actor): Promise<void> {
  const paymentId = requireId(id, 'id');
  const rows = await db
    .select({ payment: creditPayments, credit: credits })
    .from(creditPayments)
    .innerJoin(credits, eq(credits.id, creditPayments.creditId))
    .where(and(eq(creditPayments.id, paymentId), eq(credits.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'To‘lov topilmadi');

  // Yozuv allaqachon qo'lda o'chirilgan bo'lishi mumkin — bu xato emas.
  if (row.payment.batchId) {
    await transactions.remove(row.payment.batchId, actor).catch(() => undefined);
  }
  await db.delete(creditPayments).where(eq(creditPayments.id, paymentId));
}

/** Kassaga yozishda ishlatiladigan standart valyuta — forma uchun. */
export async function baseCurrency(organizationId: string): Promise<string> {
  return (await getConfig(organizationId)).baseCurrency;
}
