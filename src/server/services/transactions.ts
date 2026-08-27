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

import { and, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { db, transactional } from '@/db';
import { accounts, categories, points, transactions } from '@/db/schema';
import type { TransactionRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type {
  BalanceQuery,
  DashboardQuery,
  ListTransactionsQuery,
  SaveTransactionInput,
} from '@/shared/api';
import type {
  AccountBalance,
  DashboardStats,
  Page,
  Transaction,
  TransactionBatch,
  TransactionKind,
  TransactionPage,
} from '@/shared/types';
import { combineBalances, validateTransferShape } from '@/shared/balance';
import type { AccountMovement } from '@/shared/balance';
import { computeDashboard } from '@/shared/stats';
import { convertMinor, parseAmountToMinor } from '@/shared/money';
import { isIsoDate, minIso, maxIso, todayIso } from '@/shared/dates';
import { normalizePaging, optionalId, requireIsoDate, requireTransactionKind } from '@/shared/validation';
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

async function requireAccount(organizationId: string, accountId: unknown, field: string) {
  const id = optionalId(accountId, field);
  if (!id) throw validationError('Hisobni tanlang', field);
  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.organizationId, organizationId)))
    .limit(1);
  const account = rows[0];
  if (!account) throw validationError('Bunday hisob yo‘q', field);
  return account;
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
    throw validationError(
      `Summa ${config.maxTransactionAmount.toLocaleString('en-US')} dan oshmasin`,
      field,
    );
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

    for (const entry of entries) {
      const raw = String(entry?.amount ?? '').trim();
      if (raw === '' || raw === '0') continue;

      const account = await requireAccount(organizationId, entry?.accountId, 'accountId');
      if (seen.has(account.id)) {
        throw validationError(`«${account.name}» hisobi ikki marta ko‘rsatilgan`, 'entries');
      }
      seen.add(account.id);

      const amountMinor = await parsePositiveAmount(organizationId, raw, account.currency, 'entries');
      const { rate, baseMinor } = await toBase(organizationId, amountMinor, account.currency, date);
      rows.push({
        accountId: account.id,
        amountMinor,
        currency: account.currency,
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

  const account = await requireAccount(organizationId, input.accountId, 'accountId');
  const amountMinor = await parsePositiveAmount(organizationId, input.amount, account.currency, 'amount');

  if (kind === 'expense') {
    const { rate, baseMinor } = await toBase(organizationId, amountMinor, account.currency, date);
    return [
      {
        accountId: account.id,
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

  const counter = await requireAccount(organizationId, input.counterAccountId, 'counterAccountId');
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

export async function save(input: SaveTransactionInput, actor: Actor): Promise<{ batchId: string }> {
  const organizationId = actor.organizationId;
  const config = await getConfig(organizationId);
  const kind = requireTransactionKind(input.kind);
  const date = requireIsoDate(input.date, 'sana');

  const note = String(input.note ?? '').trim();
  if (note.length > config.maxNoteLength) {
    throw validationError(`Izoh ${config.maxNoteLength} ta belgidan oshmasin`, 'note');
  }

  const pointId = optionalId(input.pointId, 'pointId');
  let firmId = optionalId(input.firmId, 'firmId');

  if (pointId) {
    const rows = await db
      .select()
      .from(points)
      .where(and(eq(points.id, pointId), eq(points.organizationId, organizationId)))
      .limit(1);
    const point = rows[0];
    if (!point) throw validationError('Bunday savdo nuqtasi yo‘q', 'pointId');
    // Firma nuqta orqali aniqlanadi — nomdan taxmin qilinmaydi.
    firmId = point.firmId;
  }

  const categoryId = optionalId(input.categoryId, 'categoryId');
  if (categoryId) {
    const rows = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.organizationId, organizationId)))
      .limit(1);
    if (rows.length === 0) throw validationError('Bunday kategoriya yo‘q', 'categoryId');
  }
  if (kind === 'expense' && !categoryId) throw validationError('Kategoriyani tanlang', 'categoryId');

  const rows = await prepareRows(organizationId, input, kind, date);
  const existingBatchId = optionalId(input.batchId, 'batchId');

  return transactional(async (tx) => {
    let batchId = existingBatchId;

    if (existingBatchId) {
      const existing = await tx
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.organizationId, organizationId),
            eq(transactions.batchId, existingBatchId),
            isNull(transactions.deletedAt),
          ),
        )
        .for('update');

      if (existing.length === 0) throw new AppError('NOT_FOUND', 'Tahrirlanayotgan yozuv topilmadi');

      // Eski qatorlar yumshoq o'chiriladi — moliyaviy tarix saqlanadi.
      await tx
        .update(transactions)
        .set({ deletedAt: new Date(), deletedBy: actor.id })
        .where(
          and(
            eq(transactions.organizationId, organizationId),
            eq(transactions.batchId, existingBatchId),
            isNull(transactions.deletedAt),
          ),
        );

      await audit.record(
        actor,
        'transaction.edit',
        'transaction',
        existingBatchId,
        { before: existing.map((row) => ({ accountId: row.accountId, amountMinor: row.amountMinor })) },
        tx,
      );
    } else {
      batchId = crypto.randomUUID();
    }

    const finalBatchId = batchId ?? crypto.randomUUID();
    await tx.insert(transactions).values(
      rows.map((row) => ({
        organizationId,
        batchId: finalBatchId,
        date,
        kind,
        firmId,
        pointId,
        categoryId,
        accountId: row.accountId,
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
      })),
    );

    if (!existingBatchId) {
      await audit.record(
        actor,
        'transaction.create',
        'transaction',
        finalBatchId,
        { kind, date, rows: rows.length },
        tx,
      );
    }
    return { batchId: finalBatchId };
  });
}

export async function batchKind(organizationId: string, batchId: string): Promise<TransactionKind | null> {
  const rows = await db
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

export async function remove(batchId: string, actor: Actor): Promise<void> {
  await transactional(async (tx) => {
    const updated = await tx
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

    if (updated.length === 0) throw new AppError('NOT_FOUND', 'Yozuv topilmadi');
    await audit.record(actor, 'transaction.delete', 'transaction', batchId, { rows: updated.length }, tx);
  });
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
      parts.push(inArray(transactions.pointId, matchedPoints.map((row) => row.id)));
    }
    if (matchedCategories.length > 0) {
      parts.push(inArray(transactions.categoryId, matchedCategories.map((row) => row.id)));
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
    db.select({ total: sql<number>`count(*)::int` }).from(transactions).where(where),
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
    // `bigint` drayverdan satr bo'lib kelishi mumkin, shuning uchun Number().
    db
      .select({ sum: sql<string>`coalesce(sum(${transactions.baseAmountMinor}), 0)::bigint` })
      .from(transactions)
      .where(where),
  ]);

  const totalMinor = Number(summed[0]?.sum ?? 0);

  const batchIds = batchRows.map((row) => row.batchId);
  if (batchIds.length === 0) {
    return { items: [], total: counted[0]?.total ?? 0, totalMinor, offset: paging.offset, limit: paging.limit };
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

export async function balances(organizationId: string, query: BalanceQuery): Promise<AccountBalance[]> {
  const config = await getConfig(organizationId);
  const catalog = await getCatalog(organizationId);
  const asOf = query.asOf && isIsoDate(query.asOf) ? query.asOf : undefined;

  const conditions: SQL[] = [eq(transactions.organizationId, organizationId), isNull(transactions.deletedAt)];
  if (asOf) conditions.push(lte(transactions.date, asOf));

  // Butun jadval emas, faqat hisob/tur kesimidagi yig'indilar olinadi.
  const outgoing = await db
    .select({
      accountId: transactions.accountId,
      kind: transactions.kind,
      total: sql<number>`sum(${transactions.amountMinor})::bigint`,
    })
    .from(transactions)
    .where(and(...conditions))
    .groupBy(transactions.accountId, transactions.kind);

  const incoming = await db
    .select({
      accountId: transactions.counterAccountId,
      total: sql<number>`sum(${transactions.counterAmountMinor})::bigint`,
    })
    .from(transactions)
    .where(and(...conditions, eq(transactions.kind, 'transfer')))
    .groupBy(transactions.counterAccountId);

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

  const rates = await currentRates(
    organizationId,
    catalog.accounts.map((account) => account.currency),
    todayIso(),
  );

  return combineBalances(catalog.accounts, movements, {
    baseCurrency: config.baseCurrency,
    rates,
    ...(asOf ? { asOf } : {}),
  });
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

  const config = await getConfig(organizationId);
  const catalog = await getCatalog(organizationId);

  // Faqat kerakli oraliqdagi yozuvlar yuklanadi (joriy + taqqoslash davri).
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
