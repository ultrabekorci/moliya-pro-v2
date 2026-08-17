/**
 * Ma'lumotnomalar: firmalar, hisoblar, savdo nuqtalari, kategoriyalar.
 *
 * Hech qanday biznes nomi kodda yozilmagan — hammasi shu jadvallardan keladi.
 * Nomlarning takrorlanmasligini baza indeksi kafolatlaydi, ishlatilayotgan
 * yozuvni o'chirishga esa tashqi kalit cheklovi yo'l qo'ymaydi.
 */

import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, firms, points, transactions } from '@/db/schema';
import type { AccountRow, CategoryRow, FirmRow, PointRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type { AccountInput, CategoryInput, FirmInput, PointInput } from '@/shared/api';
import type { Account, Catalog, Category, ExpenseAllocation, Firm, Point } from '@/shared/types';
import { CATEGORY_KINDS, EXPENSE_ALLOCATIONS } from '@/shared/types';
import {
  LIMITS,
  requireBoolean,
  requireCurrency,
  requireEnum,
  requireId,
  requireString,
} from '@/shared/validation';

// ---------------------------------------------------------------------------
// O'qish
// ---------------------------------------------------------------------------

function toFirm(row: FirmRow): Firm {
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    expenseAllocation: row.expenseAllocation as ExpenseAllocation,
    sortOrder: row.sortOrder,
  };
}

function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    name: row.name,
    currency: row.currency,
    active: row.active,
    showInBalance: row.showInBalance,
    sortOrder: row.sortOrder,
  };
}

function toPoint(row: PointRow): Point {
  return {
    id: row.id,
    name: row.name,
    firmId: row.firmId,
    active: row.active,
    excludeFromRevenue: row.excludeFromRevenue,
    sortOrder: row.sortOrder,
  };
}

function toCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as Category['kind'],
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

export async function getCatalog(): Promise<Catalog> {
  const [firmRows, accountRows, pointRows, categoryRows] = await Promise.all([
    db.select().from(firms).orderBy(firms.sortOrder, firms.name),
    db.select().from(accounts).orderBy(accounts.sortOrder, accounts.name),
    db.select().from(points).orderBy(points.sortOrder, points.name),
    db.select().from(categories).orderBy(categories.sortOrder, categories.name),
  ]);

  return {
    firms: firmRows.map(toFirm),
    accounts: accountRows.map(toAccount),
    points: pointRows.map(toPoint),
    categories: categoryRows.map(toCategory),
  };
}

// ---------------------------------------------------------------------------
// Yordamchilar
// ---------------------------------------------------------------------------

type NamedTable = typeof firms | typeof accounts | typeof points | typeof categories;

async function nextSortOrder(table: NamedTable): Promise<number> {
  const rows = await db.select({ max: sql<number>`coalesce(max(sort_order), 0)::int` }).from(table);
  return (rows[0]?.max ?? 0) + 10;
}

async function assertNameFree(table: NamedTable, name: string, currentId: string | null, label: string): Promise<void> {
  const clash = await db
    .select({ id: table.id })
    .from(table)
    .where(
      currentId
        ? and(sql`lower(${table.name}) = lower(${name})`, ne(table.id, currentId))
        : sql`lower(${table.name}) = lower(${name})`,
    )
    .limit(1);
  if (clash.length > 0) throw validationError(`Bunday ${label} allaqachon mavjud: «${name}»`, 'name');
}

function usageError(label: string): AppError {
  return new AppError(
    'CONFLICT',
    `Bu ${label} yozuvlarda ishlatilgan, shuning uchun o‘chirib bo‘lmaydi. ` +
      'Uni "nofaol" qilib qo‘ying — eski hisobotlar buzilmaydi, yangi yozuvlarda esa ko‘rinmaydi.',
  );
}

async function isUsed(where: ReturnType<typeof eq>): Promise<boolean> {
  const rows = await db.select({ id: transactions.id }).from(transactions).where(where).limit(1);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Firmalar
// ---------------------------------------------------------------------------

export async function saveFirm(input: FirmInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const expenseAllocation = input.expenseAllocation
    ? requireEnum(input.expenseAllocation, EXPENSE_ALLOCATIONS, 'expenseAllocation')
    : 'proRataIncome';
  const id = input.id ? requireId(input.id, 'id') : null;

  await assertNameFree(firms, name, id, 'firma');

  if (id) {
    const rows = await db
      .update(firms)
      .set({
        name,
        expenseAllocation,
        active: requireBoolean(input.active, true),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(firms.id, id))
      .returning({ id: firms.id });
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'Firma topilmadi');
    return { id };
  }

  const rows = await db
    .insert(firms)
    .values({
      name,
      expenseAllocation,
      active: requireBoolean(input.active, true),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(firms),
    })
    .returning({ id: firms.id });
  return { id: rows[0]!.id };
}

export async function deleteFirm(id: string): Promise<void> {
  const usedByPoint = await db.select({ id: points.id }).from(points).where(eq(points.firmId, id)).limit(1);
  if (usedByPoint.length > 0) {
    throw new AppError(
      'CONFLICT',
      'Avval bu firmaga tegishli savdo nuqtalarini o‘chiring yoki boshqa firmaga o‘tkazing',
    );
  }
  if (await isUsed(eq(transactions.firmId, id))) throw usageError('firma');

  const rows = await db.delete(firms).where(eq(firms.id, id)).returning({ id: firms.id });
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Firma topilmadi');
}

// ---------------------------------------------------------------------------
// Hisoblar
// ---------------------------------------------------------------------------

export async function saveAccount(input: AccountInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const currency = requireCurrency(input.currency);
  const id = input.id ? requireId(input.id, 'id') : null;

  await assertNameFree(accounts, name, id, 'hisob');

  if (id) {
    const existing = await db.select().from(accounts).where(eq(accounts.id, id)).limit(1);
    const current = existing[0];
    if (!current) throw new AppError('NOT_FOUND', 'Hisob topilmadi');

    // Valyutani o'zgartirish mavjud qoldiqni ma'nosiz qilib qo'yadi.
    if (current.currency !== currency) {
      const used = await isUsed(eq(transactions.accountId, id));
      const usedAsCounter = await isUsed(eq(transactions.counterAccountId, id));
      if (used || usedAsCounter) {
        throw validationError(
          'Bu hisobda yozuvlar bor — valyutasini o‘zgartirib bo‘lmaydi. Yangi hisob oching.',
          'currency',
        );
      }
    }

    await db
      .update(accounts)
      .set({
        name,
        currency,
        active: requireBoolean(input.active, current.active),
        showInBalance: requireBoolean(input.showInBalance, current.showInBalance),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(accounts.id, id));
    return { id };
  }

  const rows = await db
    .insert(accounts)
    .values({
      name,
      currency,
      active: requireBoolean(input.active, true),
      showInBalance: requireBoolean(input.showInBalance, true),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(accounts),
    })
    .returning({ id: accounts.id });
  return { id: rows[0]!.id };
}

export async function deleteAccount(id: string): Promise<void> {
  if ((await isUsed(eq(transactions.accountId, id))) || (await isUsed(eq(transactions.counterAccountId, id)))) {
    throw usageError('hisob');
  }
  const rows = await db.delete(accounts).where(eq(accounts.id, id)).returning({ id: accounts.id });
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Hisob topilmadi');
}

// ---------------------------------------------------------------------------
// Savdo nuqtalari
// ---------------------------------------------------------------------------

export async function savePoint(input: PointInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const firmId = requireId(input.firmId, 'firma');
  const id = input.id ? requireId(input.id, 'id') : null;

  const firm = await db.select({ id: firms.id }).from(firms).where(eq(firms.id, firmId)).limit(1);
  if (firm.length === 0) throw validationError('Bunday firma yo‘q', 'firmId');

  await assertNameFree(points, name, id, 'savdo nuqtasi');

  if (id) {
    const rows = await db
      .update(points)
      .set({
        name,
        firmId,
        active: requireBoolean(input.active, true),
        excludeFromRevenue: requireBoolean(input.excludeFromRevenue, false),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(points.id, id))
      .returning({ id: points.id });
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'Savdo nuqtasi topilmadi');
    return { id };
  }

  const rows = await db
    .insert(points)
    .values({
      name,
      firmId,
      active: requireBoolean(input.active, true),
      excludeFromRevenue: requireBoolean(input.excludeFromRevenue, false),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(points),
    })
    .returning({ id: points.id });
  return { id: rows[0]!.id };
}

export async function deletePoint(id: string): Promise<void> {
  if (await isUsed(eq(transactions.pointId, id))) throw usageError('savdo nuqtasi');
  const rows = await db.delete(points).where(eq(points.id, id)).returning({ id: points.id });
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Savdo nuqtasi topilmadi');
}

// ---------------------------------------------------------------------------
// Kategoriyalar
// ---------------------------------------------------------------------------

export async function saveCategory(input: CategoryInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const kind = requireEnum(input.kind, CATEGORY_KINDS, 'kind');
  const id = input.id ? requireId(input.id, 'id') : null;

  await assertNameFree(categories, name, id, 'kategoriya');

  if (id) {
    const rows = await db
      .update(categories)
      .set({
        name,
        kind,
        active: requireBoolean(input.active, true),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(categories.id, id))
      .returning({ id: categories.id });
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'Kategoriya topilmadi');
    return { id };
  }

  const rows = await db
    .insert(categories)
    .values({
      name,
      kind,
      active: requireBoolean(input.active, true),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(categories),
    })
    .returning({ id: categories.id });
  return { id: rows[0]!.id };
}

export async function deleteCategory(id: string): Promise<void> {
  if (await isUsed(eq(transactions.categoryId, id))) throw usageError('kategoriya');
  const rows = await db.delete(categories).where(eq(categories.id, id)).returning({ id: categories.id });
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Kategoriya topilmadi');
}

// ---------------------------------------------------------------------------
// Birinchi ishga tushirish
// ---------------------------------------------------------------------------

/** Bo'sh bazani ishlashga yaroqli minimal katalog bilan to'ldiradi. */
export async function seedDefaults(baseCurrency: string): Promise<void> {
  const existing = await db.select({ id: firms.id }).from(firms).limit(1);
  if (existing.length > 0) return;

  const [firm] = await db
    .insert(firms)
    .values({ name: 'Asosiy firma', expenseAllocation: 'proRataIncome', sortOrder: 10 })
    .returning({ id: firms.id });

  await db.insert(accounts).values([
    { name: 'Naqd', currency: baseCurrency, sortOrder: 10 },
    { name: 'Plastik', currency: baseCurrency, sortOrder: 20 },
    { name: 'Bank hisobi', currency: baseCurrency, sortOrder: 30 },
    { name: 'Dollar kassa', currency: 'USD', sortOrder: 40 },
  ]);

  await db.insert(categories).values([
    { name: 'Savdo tushumi', kind: 'income', sortOrder: 10 },
    { name: 'Ish haqi', kind: 'expense', sortOrder: 20 },
    { name: 'Ijara', kind: 'expense', sortOrder: 30 },
    { name: 'Tovar xaridi', kind: 'expense', sortOrder: 40 },
    { name: 'Kommunal', kind: 'expense', sortOrder: 50 },
    { name: 'Boshqa', kind: 'both', sortOrder: 60 },
  ]);

  if (firm) {
    await db.insert(points).values({ name: 'Asosiy do‘kon', firmId: firm.id, sortOrder: 10 });
  }
}
