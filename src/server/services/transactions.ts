/**
 * Tranzaksiyalar xizmati — tizimning yuragi.
 *
 * Muhim yechimlar:
 *  - Summa hisobning O'Z valyutasida saqlanadi; hisobot valyutasidagi
 *    ekvivalent alohida maydonda. Yozuvni tahrirlaganda qayta konvertatsiya
 *    qilinmaydi.
 *  - Guruhni tahrirlash bitta ma'lumotlar bazasi tranzaksiyasida bajariladi:
 *    eskisi yumshoq o'chiriladi, yangisi qo'shiladi — oraliq holat ko'rinmaydi.
 *  - Ro'yxat va balans SQL darajasida hisoblanadi: butun jadval xotiraga
 *    yuklanmaydi.
 */

import { and, desc, eq, gte, ilike, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { db, transactional } from '@/db';
import type { Tx } from '@/db';
import { accounts, categories, firms, points, transactions } from '@/db/schema';
import type { TransactionRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type {
  AccountLedgerQuery,
  BalanceQuery,
  DashboardQuery,
  ReportQuery,
  ReportResult,
  ListTransactionsQuery,
  SaveTransactionInput,
} from '@/shared/api';
import type {
  AccountBalance,
  AccountLedger,
  AccountLedgerMove,
  Catalog,
  IsoDate,
  MinorUnits,
  DashboardStats,
  Page,
  Transaction,
  TransactionBatch,
  TransactionKind,
  TransactionPage,
} from '@/shared/types';
import { combineBalances, movementDelta, validateTransferShape } from '@/shared/balance';
import type { AccountMovement } from '@/shared/balance';
import { computeDashboard, computeFirmReport, computeSliceTrends, computeTrendReport } from '@/shared/stats';
import { convertMinor, parseAmountToMinor } from '@/shared/money';
import { isIsoDate, minIso, maxIso, todayIso } from '@/shared/dates';
import {
  normalizePaging,
  optionalId,
  requireId,
  requireIsoDate,
  requireTransactionKind,
} from '@/shared/validation';
import { getCatalog } from './catalog';
import { getConfig } from './config';
import { currentRates, getRate } from './fx';
import * as audit from './audit';
import type { Actor } from './audit';

// ---------------------------------------------------------------------------
// Mapper
// ---------------------------------------------------------------------------

function toDomain(row: TransactionRow): Transaction {
  return {
    id: row.id,
    batchId: row.batchId,
    date: row.date,
    kind: row.kind as TransactionKind,
    firmId: row.firmId,
    pointId: row.pointId,
    categoryId: row.categoryId,
    accountId: row.accountId,
    channelId: row.channelId,
    amountMinor: row.amountMinor,
    currency: row.currency,
    counterAccountId: row.counterAccountId,
    counterAmountMinor: row.counterAmountMinor,
    counterCurrency: row.counterCurrency,
    fxRate: row.fxRate,
    baseAmountMinor: row.baseAmountMinor,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy ?? '',
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy ?? '',
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    deletedBy: row.deletedBy,
  };
}

// ---------------------------------------------------------------------------
// Saqlash
// ---------------------------------------------------------------------------

/**
 * Tanlangan to'lov usulini haqiqiy hisobga aylantiradi.
 *
 * Foydalanuvchi «Uzcard» ni tanlaydi, lekin pul Bankda turadi. Shuning uchun
 * summa DOIM `settled` hisobiga yoziladi, `channel` esa faqat «qaysi yo'l
 * bilan» degan savol uchun saqlanadi. Balans va valyuta hisobi shu tufayli
 * kanallardan butunlay xabarsiz qoladi.
 */
interface Chosen {
  /** Pul haqiqatan turadigan hisob. */
  settled: typeof accounts.$inferSelect;
  /** Foydalanuvchi tanlagan kanal — hisobning o'zi tanlangan bo'lsa `null`. */
  channelId: string | null;
  /** Xabarlarda foydalanuvchi ko'rgan nom turishi uchun. */
  chosenName: string;
}

async function requireAccount(organizationId: string, accountId: unknown, field: string): Promise<Chosen> {
  const id = optionalId(accountId, field);
  if (!id) throw validationError('Kassani tanlang', field);
  // Tanlangan hisob va (kanal bo'lsa) pul tushadigan hisob BITTA so'rovda.
  const rows = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.organizationId, organizationId),
        or(
          eq(accounts.id, id),
          sql`${accounts.id} = (select a2.settles_into_id from accounts a2 where a2.id = ${id} and a2.organization_id = ${organizationId})`,
        ),
      ),
    );
  const account = rows.find((row) => row.id === id);
  if (!account) throw validationError('Bunday kassa yo‘q', field);

  if (!account.settlesIntoId) {
    return { settled: account, channelId: null, chosenName: account.name };
  }

  const settled = rows.find((row) => row.id === account.settlesIntoId);
  if (!settled) throw validationError(`«${account.name}» qaysi kassaga tushishi sozlanmagan`, field);

  return { settled, channelId: account.id, chosenName: account.name };
}

async function parsePositiveAmount(
  organizationId: string,
  raw: unknown,
  currency: string,
  field: string,
): Promise<number> {
  let minor: number;
  try {
    minor = parseAmountToMinor(typeof raw === 'number' ? raw : String(raw ?? ''), currency);
  } catch (error) {
    throw validationError(error instanceof Error ? error.message : 'Summa noto‘g‘ri', field);
  }
  if (minor <= 0) throw validationError('Summa noldan katta bo‘lishi kerak', field);

  const config = await getConfig(organizationId);
  const maxMinor = parseAmountToMinor(config.maxTransactionAmount, currency);
  if (minor > maxMinor) {
    throw validationError(`Summa ${config.maxTransactionAmount.toLocaleString('en-US')} dan oshmasin`, field);
  }
  return minor;
}

async function toBase(organizationId: string, amountMinor: number, currency: string, date: string) {
  const config = await getConfig(organizationId);
  if (currency.toUpperCase() === config.baseCurrency.toUpperCase()) {
    return { rate: 1, baseMinor: amountMinor };
  }
  const { rate } = await getRate(organizationId, date, currency);
  return { rate, baseMinor: convertMinor(amountMinor, currency, config.baseCurrency, rate) };
}

interface PreparedRow {
  accountId: string;
  channelId: string | null;
  amountMinor: number;
  currency: string;
  counterAccountId: string | null;
  counterAmountMinor: number | null;
  counterCurrency: string | null;
  fxRate: number;
  baseAmountMinor: number;
}

async function prepareRows(
  organizationId: string,
  input: SaveTransactionInput,
  kind: TransactionKind,
  date: string,
): Promise<PreparedRow[]> {
  if (kind === 'income') {
    const entries = Array.isArray(input.entries) ? input.entries : [];
    const rows: PreparedRow[] = [];
    const seen = new Set<string>();

    const filled = entries.filter((entry) => {
      const raw = String(entry?.amount ?? '').trim();
      return raw !== '' && raw !== '0';
    });
    // Hisoblar bir vaqtda tekshiriladi — har bir to'lov usuli uchun alohida kutmasdan.
    const chosenList = await Promise.all(
      filled.map((entry) => requireAccount(organizationId, entry?.accountId, 'accountId')),
    );

    for (const [index, entry] of filled.entries()) {
      const raw = String(entry?.amount ?? '').trim();
      const chosen = chosenList[index]!;
      // Takrorlanish TANLANGAN usul bo'yicha: Uzcard ham, Humo ham Bankka
      // tushadi, lekin bu ikkita alohida qator — birlashtirib bo'lmaydi.
      const chosenId = chosen.channelId ?? chosen.settled.id;
      if (seen.has(chosenId)) {
        throw validationError(`«${chosen.chosenName}» ikki marta ko‘rsatilgan`, 'entries');
      }
      seen.add(chosenId);

      const currency = chosen.settled.currency;
      const amountMinor = await parsePositiveAmount(organizationId, raw, currency, 'entries');
      const { rate, baseMinor } = await toBase(organizationId, amountMinor, currency, date);
      rows.push({
        accountId: chosen.settled.id,
        channelId: chosen.channelId,
        amountMinor,
        currency,
        counterAccountId: null,
        counterAmountMinor: null,
        counterCurrency: null,
        fxRate: rate,
        baseAmountMinor: baseMinor,
      });
    }

    if (rows.length === 0) throw validationError('Kamida bitta to‘lov summasini kiriting', 'entries');
    return rows;
  }

  const chosen = await requireAccount(organizationId, input.accountId, 'accountId');
  const account = chosen.settled;
  const amountMinor = await parsePositiveAmount(organizationId, input.amount, account.currency, 'amount');

  if (kind === 'expense') {
    const { rate, baseMinor } = await toBase(organizationId, amountMinor, account.currency, date);
    return [
      {
        accountId: account.id,
        channelId: chosen.channelId,
        amountMinor,
        currency: account.currency,
        counterAccountId: null,
        counterAmountMinor: null,
        counterCurrency: null,
        fxRate: rate,
        baseAmountMinor: baseMinor,
      },
    ];
  }

  const counter = (await requireAccount(organizationId, input.counterAccountId, 'counterAccountId')).settled;
  const shapeError = validateTransferShape({
    kind: 'transfer',
    accountId: account.id,
    counterAccountId: counter.id,
  });
  if (shapeError) throw validationError(shapeError, 'counterAccountId');

  const sameCurrency = account.currency.toUpperCase() === counter.currency.toUpperCase();
  const rawCounter =
    input.counterAmount === undefined || input.counterAmount === null || input.counterAmount === ''
      ? null
      : input.counterAmount;

  if (!sameCurrency && rawCounter === null) {
    throw validationError('Turli valyutadagi o‘tkazma uchun ikkinchi summani kiriting', 'counterAmount');
  }

  const counterAmountMinor =
    rawCounter === null
      ? amountMinor
      : await parsePositiveAmount(organizationId, rawCounter, counter.currency, 'counterAmount');

  const { rate, baseMinor } = await toBase(organizationId, amountMinor, account.currency, date);
  return [
    {
      accountId: account.id,
      channelId: chosen.channelId,
      amountMinor,
      currency: account.currency,
      counterAccountId: counter.id,
      counterAmountMinor,
      counterCurrency: counter.currency,
      fxRate: rate,
      baseAmountMinor: baseMinor,
    },
  ];
}

/**
 * Saqlash — bazaga iloji boricha kam borib-kelish bilan.
 *
 *  - Yangi yozuv BITTA `INSERT` (bir nechta qator bo'lsa ham) — bitta
 *    so'rovning o'zi atomik, `BEGIN/COMMIT` kerak emas.
 *  - Tahrirda eski qatorlarni yopish va yangisini yozish bitta tranzaksiyada,
 *    ikkalasi bir vaqtda yuboriladi (pipelining).
 *  - Audit yozuvi javobdan KEYIN yoziladi (`audit.record` → `after()`).
 */
export async function save(input: SaveTransactionInput, actor: Actor): Promise<{ batchId: string }> {
  const prepared = await prepareWrite(input, actor);
  const result = prepared.existingBatchId
    ? await transactional((tx) => prepared.write(tx))
    : await prepared.write(db);
  await audit.record(actor, result.audit.action, 'transaction', result.batchId, result.audit.details);
  return { batchId: result.batchId };
}

/**
 * Yozuvni tekshiradi va tayyorlaydi (barcha o'qishlar shu yerda, `db` orqali),
 * so'ng tranzaksiya ICHIDA bajariladigan yozish funksiyasini qaytaradi.
 *
 * Ikkiga bo'linishi shart: productionda ulanishlar hovuzi bitta, ya'ni
 * tranzaksiya ichida `db` bilan so'rov yuborilsa u bo'shamaydigan ulanishni
 * kutib qotib qoladi. Chaqiruvchi (qarz/oylik to'lovi) yozishni o'z
 * tranzaksiyasiga qo'shadi.
 */
export async function prepareSave(
  input: SaveTransactionInput,
  actor: Actor,
): Promise<{ batchId: string; write(tx: Tx): Promise<void> }> {
  const prepared = await prepareWrite(input, actor);
  return {
    // `batchId` oldindan ma'lum — chaqiruvchi o'z yozuvini shu bilan BIR
    // vaqtda jo'nata oladi.
    batchId: prepared.batchId,
    // Chaqiruvchining tranzaksiyasi ichida: audit ham shu tranzaksiyada, aks
    // holda bekor qilingan to'lov uchun «yaratildi» degan yozuv qolib ketardi.
    async write(tx) {
      if (prepared.existingBatchId) {
        const result = await prepared.write(tx);
        await audit.record(actor, result.audit.action, 'transaction', result.batchId, result.audit.details, tx);
        return;
      }
      await Promise.all([
        prepared.write(tx),
        audit.record(actor, 'transaction.create', 'transaction', prepared.batchId, prepared.createDetails, tx),
      ]);
    },
  };
}

type Executor = Tx | typeof db;

interface PreparedWrite {
  existingBatchId: string | null;
  batchId: string;
  createDetails: unknown;
  write(executor: Executor): Promise<{ batchId: string; audit: { action: string; details: unknown } }>;
}

async function prepareWrite(input: SaveTransactionInput, actor: Actor): Promise<PreparedWrite> {
  const organizationId = actor.organizationId;
  const config = await getConfig(organizationId);
  const kind = requireTransactionKind(input.kind);
  const date = requireIsoDate(input.date, 'sana');

  const note = String(input.note ?? '').trim();
  if (note.length > config.maxNoteLength) {
    throw validationError(`Izoh ${config.maxNoteLength} ta belgidan oshmasin`, 'note');
  }

  const pointId = optionalId(input.pointId, 'pointId');
  const inputFirmId = optionalId(input.firmId, 'firmId');
  const categoryId = optionalId(input.categoryId, 'categoryId');
  if (kind === 'expense' && !categoryId) throw validationError('Kategoriyani tanlang', 'categoryId');

  // Barcha tekshiruvlar BIR vaqtda — har biri bazaga alohida borib-kelish.
  const [point, firmOk, categoryOk, rows] = await Promise.all([
    pointId
      ? db
          .select()
          .from(points)
          .where(and(eq(points.id, pointId), eq(points.organizationId, organizationId)))
          .limit(1)
          .then((found) => found[0] ?? null)
      : Promise.resolve(null),
    // Nuqtasiz yozuvda firma to'g'ridan-to'g'ri keladi — u ham SHU
    // tashkilotniki bo'lishi shart.
    !pointId && inputFirmId
      ? db
          .select({ id: firms.id })
          .from(firms)
          .where(and(eq(firms.id, inputFirmId), eq(firms.organizationId, organizationId)))
          .limit(1)
          .then((found) => found.length > 0)
      : Promise.resolve(true),
    categoryId
      ? db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.id, categoryId), eq(categories.organizationId, organizationId)))
          .limit(1)
          .then((found) => found.length > 0)
      : Promise.resolve(true),
    prepareRows(organizationId, input, kind, date),
  ]);

  if (pointId && !point) throw validationError('Bunday savdo nuqtasi yo‘q', 'pointId');
  if (!firmOk) throw validationError('Bunday firma yo‘q', 'firmId');
  if (!categoryOk) throw validationError('Bunday kategoriya yo‘q', 'categoryId');
  // Firma nuqta orqali aniqlanadi — nomdan taxmin qilinmaydi.
  const firmId = point ? point.firmId : inputFirmId;
  const existingBatchId = optionalId(input.batchId, 'batchId');
  const batchId = existingBatchId ?? crypto.randomUUID();
  const values = rows.map((row) => ({
    organizationId,
    batchId,
    date,
    kind,
    firmId,
    pointId,
    categoryId,
    accountId: row.accountId,
    channelId: row.channelId,
    amountMinor: row.amountMinor,
    currency: row.currency,
    counterAccountId: row.counterAccountId,
    counterAmountMinor: row.counterAmountMinor,
    counterCurrency: row.counterCurrency,
    fxRate: row.fxRate,
    baseAmountMinor: row.baseAmountMinor,
    note,
    createdBy: actor.id,
    updatedBy: actor.id,
  }));

  return {
    existingBatchId,
    batchId,
    createDetails: { kind, date, rows: rows.length },
    async write(executor) {
      if (!existingBatchId) {
        await executor.insert(transactions).values(values);
        return { batchId, audit: { action: 'transaction.create', details: { kind, date, rows: rows.length } } };
      }

      // Eski qatorlar yumshoq o'chiriladi (moliyaviy tarix saqlanadi) va
      // yangisi yoziladi — ikkala so'rov bir vaqtda jo'natiladi, baza ularni
      // shu tartibda bajaradi. `UPDATE` qatorlarni qulflaydi, shuning uchun
      // alohida `SELECT … FOR UPDATE` kerak emas. Eski yozuv topilmasa xato
      // tashlanadi va tranzaksiya yangi qatorlar bilan birga bekor bo'ladi.
      const [closed] = await Promise.all([
        executor
          .update(transactions)
          .set({ deletedAt: new Date(), deletedBy: actor.id })
          .where(
            and(
              eq(transactions.organizationId, organizationId),
              eq(transactions.batchId, existingBatchId),
              isNull(transactions.deletedAt),
            ),
          )
          .returning({ accountId: transactions.accountId, amountMinor: transactions.amountMinor }),
        executor.insert(transactions).values(values),
      ]);
      if (closed.length === 0) throw new AppError('NOT_FOUND', 'Tahrirlanayotgan yozuv topilmadi');
      return { batchId, audit: { action: 'transaction.edit', details: { before: closed } } };
    },
  };
}

/** Tashkilotda (o'chirilganlari bilan birga) birorta yozuv bormi. */
export async function hasAny(organizationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.organizationId, organizationId))
    .limit(1);
  return rows.length > 0;
}

export async function batchKind(
  organizationId: string,
  batchId: string,
  outer?: Tx,
): Promise<TransactionKind | null> {
  const rows = await (outer ?? db)
    .select({ kind: transactions.kind })
    .from(transactions)
    .where(
      and(
        eq(transactions.organizationId, organizationId),
        eq(transactions.batchId, batchId),
        isNull(transactions.deletedAt),
      ),
    )
    .limit(1);
  return (rows[0]?.kind as TransactionKind | undefined) ?? null;
}

/**
 * Guruhni yumshoq o'chiradi. Bitta `UPDATE` — o'zi atomik, tranzaksiya
 * kerak emas. `outer` berilsa chaqiruvchining tranzaksiyasida bajariladi va
 * audit ham o'sha tranzaksiyaga yoziladi. `missingOk` — yozuv allaqachon
 * o'chirilgan bo'lsa xato emas (to'lovni o'chirishda).
 */
export async function remove(
  batchId: string,
  actor: Actor,
  outer?: Tx,
  options: { missingOk?: boolean } = {},
): Promise<void> {
  const executor: Executor = outer ?? db;
  {
    const updated = await executor
      .update(transactions)
      .set({ deletedAt: new Date(), deletedBy: actor.id })
      .where(
        and(
          eq(transactions.organizationId, actor.organizationId),
          eq(transactions.batchId, batchId),
          isNull(transactions.deletedAt),
        ),
      )
      .returning({ id: transactions.id });

    if (updated.length === 0) {
      if (options.missingOk) return;
      throw new AppError('NOT_FOUND', 'Yozuv topilmadi');
    }
    await audit.record(actor, 'transaction.delete', 'transaction', batchId, { rows: updated.length }, outer);
  }
}

// ---------------------------------------------------------------------------
// Ro'yxat
// ---------------------------------------------------------------------------

async function buildConditions(organizationId: string, query: ListTransactionsQuery): Promise<SQL[]> {
  const filter = query.filter ?? {};
  // Tashkilot chegarasi — birinchi va eng muhim shart.
  const conditions: SQL[] = [eq(transactions.organizationId, organizationId)];

  if (filter.includeDeleted !== true) conditions.push(isNull(transactions.deletedAt));

  if (filter.range && isIsoDate(filter.range.start) && isIsoDate(filter.range.end)) {
    conditions.push(gte(transactions.date, filter.range.start));
    conditions.push(lte(transactions.date, filter.range.end));
  }
  if (filter.kinds && filter.kinds.length > 0) {
    conditions.push(inArray(transactions.kind, filter.kinds));
  }
  if (filter.firmId) conditions.push(eq(transactions.firmId, filter.firmId));
  if (filter.pointId) conditions.push(eq(transactions.pointId, filter.pointId));
  if (filter.categoryId) conditions.push(eq(transactions.categoryId, filter.categoryId));
  if (filter.accountId) {
    const accountCondition = or(
      eq(transactions.accountId, filter.accountId),
      eq(transactions.counterAccountId, filter.accountId),
    );
    if (accountCondition) conditions.push(accountCondition);
  }

  const search = (filter.search ?? '').trim();
  if (search !== '') {
    const pattern = `%${search.replace(/[%_]/g, (char) => `\\${char}`)}%`;
    // Nom bo'yicha qidiruv: mos keluvchi katalog yozuvlari avval topiladi,
    // so'ng tranzaksiyalar ularning id'lari bo'yicha filtrlanadi.
    const [matchedPoints, matchedCategories, matchedAccounts] = await Promise.all([
      db
        .select({ id: points.id })
        .from(points)
        .where(and(eq(points.organizationId, organizationId), ilike(points.name, pattern))),
      db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.organizationId, organizationId), ilike(categories.name, pattern))),
      db
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.organizationId, organizationId), ilike(accounts.name, pattern))),
    ]);

    const parts: SQL[] = [ilike(transactions.note, pattern)];
    if (matchedPoints.length > 0) {
      parts.push(
        inArray(
          transactions.pointId,
          matchedPoints.map((row) => row.id),
        ),
      );
    }
    if (matchedCategories.length > 0) {
      parts.push(
        inArray(
          transactions.categoryId,
          matchedCategories.map((row) => row.id),
        ),
      );
    }
    if (matchedAccounts.length > 0) {
      const ids = matchedAccounts.map((row) => row.id);
      parts.push(inArray(transactions.accountId, ids));
      parts.push(inArray(transactions.counterAccountId, ids));
    }
    const searchCondition = or(...parts);
    if (searchCondition) conditions.push(searchCondition);
  }

  return conditions;
}

export async function list(organizationId: string, query: ListTransactionsQuery): Promise<Page<Transaction>> {
  const paging = normalizePaging(query.offset, query.limit);
  const where = and(...(await buildConditions(organizationId, query)));

  const [rows, counted] = await Promise.all([
    db
      .select()
      .from(transactions)
      .where(where)
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(paging.limit)
      .offset(paging.offset),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(transactions)
      .where(where),
  ]);

  return {
    items: rows.map(toDomain),
    total: counted[0]?.total ?? 0,
    offset: paging.offset,
    limit: paging.limit,
  };
}

export async function listGrouped(
  organizationId: string,
  query: ListTransactionsQuery,
): Promise<TransactionPage> {
  const paging = normalizePaging(query.offset, query.limit);
  const where = and(...(await buildConditions(organizationId, query)));

  // Avval guruh identifikatorlari sahifalanadi, so'ng ularning qatorlari olinadi —
  // shunda bitta guruh ikki sahifaga bo'linib ketmaydi.
  const [batchRows, counted, summed] = await Promise.all([
    db
      .select({
        batchId: transactions.batchId,
        lastDate: sql<string>`max(${transactions.date})`,
        lastCreated: sql<string>`max(${transactions.createdAt})`,
      })
      .from(transactions)
      .where(where)
      .groupBy(transactions.batchId)
      .orderBy(sql`max(${transactions.date}) desc`, sql`max(${transactions.createdAt}) desc`)
      .limit(paging.limit)
      .offset(paging.offset),
    db
      .select({ total: sql<number>`count(distinct ${transactions.batchId})::int` })
      .from(transactions)
      .where(where),
    // Yig'indi BUTUN tanlov bo'yicha — bitta sahifadagi qatorlardan emas.
    // Sof natija: kirim qo'shiladi, chiqim ayiriladi, o'tkazma pulni bir
    // hisobdan boshqasiga o'tkazadi xolos — yig'indiga ta'sir qilmaydi.
    // `bigint` drayverdan satr bo'lib kelishi mumkin, shuning uchun Number().
    db
      .select({
        sum: sql<string>`coalesce(sum(case ${transactions.kind}
          when 'income' then ${transactions.baseAmountMinor}
          when 'expense' then -${transactions.baseAmountMinor}
          else 0 end), 0)::bigint`,
      })
      .from(transactions)
      .where(where),
  ]);

  const totalMinor = Number(summed[0]?.sum ?? 0);

  const batchIds = batchRows.map((row) => row.batchId);
  if (batchIds.length === 0) {
    return {
      items: [],
      total: counted[0]?.total ?? 0,
      totalMinor,
      offset: paging.offset,
      limit: paging.limit,
    };
  }

  const includeDeleted = query.filter?.includeDeleted === true;
  const rows = await db
    .select()
    .from(transactions)
    .where(
      includeDeleted
        ? and(eq(transactions.organizationId, organizationId), inArray(transactions.batchId, batchIds))
        : and(
            eq(transactions.organizationId, organizationId),
            inArray(transactions.batchId, batchIds),
            isNull(transactions.deletedAt),
          ),
    );

  const byBatch = new Map<string, TransactionBatch>();
  for (const row of rows) {
    const entry = toDomain(row);
    const existing = byBatch.get(entry.batchId);
    if (existing) {
      existing.entries.push(entry);
      continue;
    }
    byBatch.set(entry.batchId, {
      batchId: entry.batchId,
      date: entry.date,
      kind: entry.kind,
      firmId: entry.firmId,
      pointId: entry.pointId,
      categoryId: entry.categoryId,
      note: entry.note,
      entries: [entry],
      updatedAt: entry.updatedAt,
      updatedBy: entry.updatedBy,
    });
  }

  return {
    items: batchIds.map((id) => byBatch.get(id)).filter((batch): batch is TransactionBatch => Boolean(batch)),
    total: counted[0]?.total ?? 0,
    totalMinor,
    offset: paging.offset,
    limit: paging.limit,
  };
}

// ---------------------------------------------------------------------------
// Balans
// ---------------------------------------------------------------------------

/**
 * `preloaded` — chaqiruvchi allaqachon o'qib qo'ygan katalog va kurslar
 * (masalan boshlang'ich yuklashda), ular qayta so'ralmaydi.
 */
export async function balances(
  organizationId: string,
  query: BalanceQuery,
  preloaded: { catalog?: Catalog; rates?: Record<string, number> } = {},
): Promise<AccountBalance[]> {
  const config = await getConfig(organizationId);
  const catalog = preloaded.catalog ?? (await getCatalog(organizationId));
  const asOf = query.asOf && isIsoDate(query.asOf) ? query.asOf : undefined;

  const conditions: SQL[] = [eq(transactions.organizationId, organizationId), isNull(transactions.deletedAt)];
  if (asOf) conditions.push(lte(transactions.date, asOf));

  // Butun jadval emas, faqat hisob/tur kesimidagi yig'indilar olinadi.
  const outgoingQuery = db
    .select({
      accountId: transactions.accountId,
      kind: transactions.kind,
      total: sql<number>`sum(${transactions.amountMinor})::bigint`,
    })
    .from(transactions)
    .where(and(...conditions))
    .groupBy(transactions.accountId, transactions.kind);

  const incomingQuery = db
    .select({
      accountId: transactions.counterAccountId,
      total: sql<number>`sum(${transactions.counterAmountMinor})::bigint`,
    })
    .from(transactions)
    .where(and(...conditions, eq(transactions.kind, 'transfer')))
    .groupBy(transactions.counterAccountId);

  // Ikkala yig'indi parallel — bittasi ikkinchisini kutmaydi.
  const [outgoing, incoming] = await Promise.all([outgoingQuery, incomingQuery]);

  const movements: AccountMovement[] = [];
  for (const row of outgoing) {
    movements.push({
      accountId: row.accountId,
      kind: row.kind as TransactionKind,
      amountMinor: Number(row.total ?? 0),
    });
  }
  // O'tkazmaning kirim tomoni alohida "harakat" sifatida qo'shiladi.
  for (const row of incoming) {
    if (!row.accountId) continue;
    movements.push({
      accountId: row.accountId,
      kind: 'transfer',
      amountMinor: 0,
      counterAccountId: row.accountId,
      counterAmountMinor: Number(row.total ?? 0),
    });
  }

  const rates =
    preloaded.rates ??
    (await currentRates(
      organizationId,
      catalog.accounts.map((account) => account.currency),
      todayIso(process.env.APP_TIMEZONE || 'UTC'),
    ));

  return combineBalances(catalog.accounts, movements, {
    baseCurrency: config.baseCurrency,
    rates,
    ...(asOf ? { asOf } : {}),
  });
}

// ---------------------------------------------------------------------------
// Hisob varaqasi
// ---------------------------------------------------------------------------

/**
 * Bitta hisobning varaqasi: davr boshidagi qoldiq, kunlik qoldiq tarixi va
 * so'nggi harakatlar.
 *
 * Kunlik yig'indilar SQL'da hisoblanadi — butun tarix xotiraga yuklanmaydi.
 * Faqat ko'rsatiladigan harakatlar (`limit`) to'liq qator sifatida olinadi.
 */
/**
 * `visibleKinds` — foydalanuvchi ko'ra oladigan yozuv turlari. Qolgan turdagi
 * harakatlar ro'yxatda summasi bilan qoladi (aks holda qoldiq zanjiri
 * uziladi), lekin tafsiloti (izoh, nuqta, kategoriya, `batchId`) yashiriladi.
 */
export async function accountLedger(
  organizationId: string,
  query: AccountLedgerQuery,
  visibleKinds: readonly TransactionKind[],
): Promise<AccountLedger> {
  const catalog = await getCatalog(organizationId);
  const accountId = requireId(query.accountId, 'hisob');
  const account = catalog.accounts.find((item) => item.id === accountId);
  if (!account) throw new AppError('NOT_FOUND', 'Kassa topilmadi');

  const start = requireIsoDate(query.range?.start, 'boshlanish sanasi');
  const end = requireIsoDate(query.range?.end, 'tugash sanasi');
  const limit = Math.min(Math.max(Math.trunc(Number(query.limit) || 20), 1), 100);

  const alive = and(eq(transactions.organizationId, organizationId), isNull(transactions.deletedAt));
  // Hisobga tegishli yozuv: undan chiqqan YOKI o'tkazma orqali unga tushgan.
  const touches = or(eq(transactions.accountId, accountId), eq(transactions.counterAccountId, accountId));

  const [priorOut, priorIn, rangeOut, rangeIn, overall, moveRows] = await Promise.all([
    db
      .select({ kind: transactions.kind, total: sql<string>`sum(${transactions.amountMinor})::bigint` })
      .from(transactions)
      .where(and(alive, eq(transactions.accountId, accountId), lt(transactions.date, start)))
      .groupBy(transactions.kind),
    db
      .select({ total: sql<string>`sum(${transactions.counterAmountMinor})::bigint` })
      .from(transactions)
      .where(
        and(
          alive,
          eq(transactions.kind, 'transfer'),
          eq(transactions.counterAccountId, accountId),
          lt(transactions.date, start),
        ),
      ),
    db
      .select({
        date: transactions.date,
        kind: transactions.kind,
        total: sql<string>`sum(${transactions.amountMinor})::bigint`,
      })
      .from(transactions)
      .where(
        and(
          alive,
          eq(transactions.accountId, accountId),
          gte(transactions.date, start),
          lte(transactions.date, end),
        ),
      )
      .groupBy(transactions.date, transactions.kind),
    db
      .select({
        date: transactions.date,
        total: sql<string>`sum(${transactions.counterAmountMinor})::bigint`,
      })
      .from(transactions)
      .where(
        and(
          alive,
          eq(transactions.kind, 'transfer'),
          eq(transactions.counterAccountId, accountId),
          gte(transactions.date, start),
          lte(transactions.date, end),
        ),
      )
      .groupBy(transactions.date),
    db
      .select({
        first: sql<string | null>`min(${transactions.date})`,
        count: sql<number>`count(*)::int`,
      })
      .from(transactions)
      .where(and(alive, touches)),
    db
      .select()
      .from(transactions)
      .where(and(alive, touches, gte(transactions.date, start), lte(transactions.date, end)))
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(limit),
  ]);

  const num = (value: string | null | undefined): number => Number(value ?? 0);

  let openingMinor = num(priorIn[0]?.total);
  for (const row of priorOut) {
    const total = num(row.total);
    openingMinor += row.kind === 'income' ? total : -total;
  }

  // Kunlik o'zgarishlar. Harakat bo'lmagan kunlar tarixga kirmaydi —
  // grafikda ular oldingi kunning qoldig'i bilan bir xil bo'lardi.
  const deltaByDate = new Map<IsoDate, MinorUnits>();
  const bump = (date: IsoDate, delta: MinorUnits): void => {
    deltaByDate.set(date, (deltaByDate.get(date) ?? 0) + delta);
  };

  let inMinor = 0;
  let outMinor = 0;
  for (const row of rangeOut) {
    const total = num(row.total);
    if (row.kind === 'income') {
      inMinor += total;
      bump(row.date, total);
    } else {
      outMinor += total;
      bump(row.date, -total);
    }
  }
  for (const row of rangeIn) {
    const total = num(row.total);
    inMinor += total;
    bump(row.date, total);
  }

  const history: { date: IsoDate; balanceMinor: MinorUnits }[] = [];
  let running = openingMinor;
  for (const date of Array.from(deltaByDate.keys()).sort()) {
    running += deltaByDate.get(date) ?? 0;
    history.push({ date, balanceMinor: running });
  }
  const closingMinor = running;

  // Qoldiq har bir harakatdan keyin: davr oxiridan orqaga qarab yuriladi.
  const moves: AccountLedgerMove[] = [];
  let after = closingMinor;
  for (const row of moveRows) {
    const tx = toDomain(row);
    const deltaMinor = movementDelta(tx, accountId);
    const visible = visibleKinds.includes(tx.kind);
    moves.push({
      id: tx.id,
      batchId: visible ? tx.batchId : '',
      date: tx.date,
      kind: tx.kind,
      deltaMinor,
      balanceAfterMinor: after,
      pointId: visible ? tx.pointId : null,
      categoryId: visible ? tx.categoryId : null,
      counterAccountId: tx.accountId === accountId ? tx.counterAccountId : tx.accountId,
      note: visible ? tx.note : '',
    });
    after -= deltaMinor;
  }

  return {
    accountId,
    currency: account.currency,
    openingMinor,
    closingMinor,
    inMinor,
    outMinor,
    history,
    firstDate: overall[0]?.first ?? null,
    entryCount: overall[0]?.count ?? 0,
    moves,
  };
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export async function dashboard(organizationId: string, query: DashboardQuery): Promise<DashboardStats> {
  if (!isIsoDate(query.range?.start) || !isIsoDate(query.range?.end)) {
    throw validationError('Davr sanalari noto‘g‘ri', 'range');
  }
  const previousRange =
    query.previousRange && isIsoDate(query.previousRange.start) && isIsoDate(query.previousRange.end)
      ? query.previousRange
      : query.range;

  // Faqat kerakli oraliqdagi yozuvlar yuklanadi (joriy + taqqoslash davri).
  const from = minIso(query.range.start, previousRange.start);
  const to = maxIso(query.range.end, previousRange.end);

  // Sozlama, katalog va yozuvlar parallel o'qiladi — ketma-ket emas.
  const [config, catalog, rows] = await Promise.all([
    getConfig(organizationId),
    getCatalog(organizationId),
    db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.organizationId, organizationId),
          isNull(transactions.deletedAt),
          gte(transactions.date, from),
          lte(transactions.date, to),
        ),
      ),
  ]);

  return computeDashboard(
    rows.map(toDomain),
    {
      firms: catalog.firms,
      points: catalog.points,
      categories: catalog.categories,
      accounts: catalog.accounts,
      baseCurrency: config.baseCurrency,
      sharedExpenseAllocation: config.sharedExpenseAllocation,
    },
    { range: query.range, firmId: optionalId(query.firmId, 'firmId') },
    previousRange,
  );
}

// ---------------------------------------------------------------------------
// Hisobotlar
// ---------------------------------------------------------------------------

/**
 * Hisobot konstruktorining yagona chaqiruvi.
 *
 * Yozuvlar bir marta yuklanadi va undan hammasi hisoblanadi: KPI'lar,
 * kesimlar, taqqoslash grafigi va firmalar kesimidagi foyda-zarar jadvali.
 * Nuqta/hisob filtri shu yerda qo'llanadi — statistika funksiyalari faqat
 * firma kesimini biladi.
 */
export async function report(organizationId: string, query: ReportQuery): Promise<ReportResult> {
  if (!isIsoDate(query.range?.start) || !isIsoDate(query.range?.end)) {
    throw validationError('Davr sanalari noto‘g‘ri', 'range');
  }
  const previousRange =
    query.previousRange && isIsoDate(query.previousRange.start) && isIsoDate(query.previousRange.end)
      ? query.previousRange
      : query.range;

  const config = await getConfig(organizationId);
  const catalog = await getCatalog(organizationId);

  const from = minIso(query.range.start, previousRange.start);
  const to = maxIso(query.range.end, previousRange.end);

  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.organizationId, organizationId),
        isNull(transactions.deletedAt),
        gte(transactions.date, from),
        lte(transactions.date, to),
      ),
    );

  const pointId = optionalId(query.pointId, 'pointId');
  const accountId = optionalId(query.accountId, 'accountId');
  const firmId = optionalId(query.firmId, 'firmId');

  let entries = rows.map(toDomain);
  if (pointId) entries = entries.filter((tx) => tx.pointId === pointId);
  if (accountId) {
    entries = entries.filter((tx) => tx.accountId === accountId || tx.counterAccountId === accountId);
  }

  const context = {
    firms: catalog.firms,
    points: catalog.points,
    categories: catalog.categories,
    accounts: catalog.accounts,
    baseCurrency: config.baseCurrency,
    sharedExpenseAllocation: config.sharedExpenseAllocation,
  };

  const stats = computeDashboard(entries, context, { range: query.range, firmId }, previousRange);

  // Taqqoslash grafigi uchun oldingi davrning o'z egri chizig'i kerak —
  // `computeDashboard` faqat joriy davrnikini qaytaradi.
  const previousStats = computeDashboard(entries, context, { range: previousRange, firmId }, previousRange);
  const sliceTrends = computeSliceTrends(entries, context, { range: query.range, firmId });

  return {
    baseCurrency: config.baseCurrency,
    stats,
    previousTrend: previousStats.trend,
    firmReport: computeFirmReport(entries, context, query.range),
    trendReport: computeTrendReport(entries, context, query.range),
    pointTrend: sliceTrends.points,
    categoryTrend: sliceTrends.categories,
  };
}
