/**
 * Ma'lumotnomalar: firmalar, hisoblar, savdo nuqtalari, kategoriyalar.
 *
 * HAR BIR amal `organizationId` bilan cheklangan — bir tashkilot boshqasining
 * ma'lumotini ko'ra ham, o'zgartira ham olmaydi. Nomlarning takrorlanmasligi
 * ham tashkilot doirasida: ikki xil tashkilotda bir xil "Naqd" bo'lishi mumkin.
 */

import { and, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, firms, points, transactions } from '@/db/schema';
import type { AccountRow, CategoryRow, FirmRow, PointRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import { findNameMatch, normalizeName } from '@/shared/names';
import type { AccountInput, CategoryInput, FirmInput, PointInput } from '@/shared/api';
import type { Account, Catalog, Category, ExpenseAllocation, Firm, Point } from '@/shared/types';
import type { AccountUsage } from '@/shared/types';
import { ACCOUNT_USAGES, CATEGORY_KINDS, EXPENSE_ALLOCATIONS } from '@/shared/types';
import {
  LIMITS,
  optionalId,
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
    settlesIntoId: row.settlesIntoId,
    usage: row.usage as AccountUsage,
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
    icon: row.icon ?? null,
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

export async function getCatalog(organizationId: string): Promise<Catalog> {
  const [firmRows, accountRows, pointRows, categoryRows] = await Promise.all([
    db
      .select()
      .from(firms)
      .where(eq(firms.organizationId, organizationId))
      .orderBy(firms.sortOrder, firms.name),
    db
      .select()
      .from(accounts)
      .where(eq(accounts.organizationId, organizationId))
      .orderBy(accounts.sortOrder, accounts.name),
    db
      .select()
      .from(points)
      .where(eq(points.organizationId, organizationId))
      .orderBy(points.sortOrder, points.name),
    db
      .select()
      .from(categories)
      .where(eq(categories.organizationId, organizationId))
      .orderBy(categories.sortOrder, categories.name),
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

async function nextSortOrder(table: NamedTable, organizationId: string): Promise<number> {
  const rows = await db
    .select({ max: sql<number>`coalesce(max(${table.sortOrder}), 0)::int` })
    .from(table)
    .where(eq(table.organizationId, organizationId));
  return (rows[0]?.max ?? 0) + 10;
}

async function assertNameFree(
  table: NamedTable,
  organizationId: string,
  name: string,
  currentId: string | null,
  label: string,
  allowSimilar = false,
): Promise<void> {
  const rows = await db
    .select({ id: table.id, name: table.name })
    .from(table)
    .where(
      currentId
        ? and(eq(table.organizationId, organizationId), ne(table.id, currentId))
        : eq(table.organizationId, organizationId),
    );
  const match = findNameMatch(
    name,
    rows.map((row) => row.name),
  );
  if (!match) return;
  if (match.kind === 'same')
    throw validationError(`Bunday ${label} allaqachon mavjud: «${match.name}»`, 'name');
  // Tahrirlashda nom o'zgarmagan bo'lsa — eski holatni qayta so'ramaymiz.
  if (!allowSimilar && currentId) {
    const [own] = await db.select({ name: table.name }).from(table).where(eq(table.id, currentId)).limit(1);
    if (own && normalizeName(own.name) === normalizeName(name)) return;
  }
  if (!allowSimilar) {
    throw validationError(
      `O‘xshash ${label} bor: «${match.name}». Dublikat emasligiga ishonchingiz komilmi?`,
      'similarName',
    );
  }
}

/**
 * Yozuv shu tashkilotga tegishli ekanini tekshiradi.
 *
 * Boshqa tashkilotning `id` si yuborilsa NOT_FOUND qaytadi — ya'ni yozuv
 * borligini ham bilib bo'lmaydi.
 */
async function requireOwned<T extends NamedTable>(
  table: T,
  organizationId: string,
  id: string,
  label: string,
): Promise<T['$inferSelect']> {
  const rows = await db
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.organizationId, organizationId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', `${label} topilmadi`);
  return row as T['$inferSelect'];
}

function usageError(label: string): AppError {
  return new AppError(
    'CONFLICT',
    `Bu ${label} yozuvlarda ishlatilgan, shuning uchun o‘chirib bo‘lmaydi. ` +
      'Uni "nofaol" qilib qo‘ying — eski hisobotlar buzilmaydi, yangi yozuvlarda esa ko‘rinmaydi.',
  );
}

async function isUsed(organizationId: string, condition: ReturnType<typeof eq>): Promise<boolean> {
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.organizationId, organizationId), condition))
    .limit(1);
  return rows.length > 0;
}

/**
 * Faqat amaldagi (o'chirilmagan) yozuvlarda ishlatilganmi. O'chirilgan
 * yozuvlar tarix uchun saqlanadi, lekin katalog bandini band qilib turmasligi
 * kerak — aks holda dublikatni tozalab bo'lmaydi.
 */
async function isUsedLive(organizationId: string, condition: ReturnType<typeof eq>): Promise<boolean> {
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.organizationId, organizationId), isNull(transactions.deletedAt), condition))
    .limit(1);
  return rows.length > 0;
}

/** O'chirilgan yozuvlardagi havolani bo'shatadi, keyin bandni o'chiradi. */
type NullableRef = typeof transactions.firmId | typeof transactions.pointId | typeof transactions.categoryId;
async function detachDeleted(organizationId: string, column: NullableRef, id: string): Promise<void> {
  const field =
    column === transactions.firmId ? 'firmId' : column === transactions.pointId ? 'pointId' : 'categoryId';
  await db
    .update(transactions)
    .set({ [field]: null })
    .where(
      and(eq(transactions.organizationId, organizationId), isNotNull(transactions.deletedAt), eq(column, id)),
    );
}

// ---------------------------------------------------------------------------
// Firmalar
// ---------------------------------------------------------------------------

export async function saveFirm(organizationId: string, input: FirmInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const expenseAllocation = input.expenseAllocation
    ? requireEnum(input.expenseAllocation, EXPENSE_ALLOCATIONS, 'expenseAllocation')
    : 'proRataIncome';
  const id = input.id ? requireId(input.id, 'id') : null;

  await assertNameFree(firms, organizationId, name, id, 'firma', input.allowSimilar === true);

  if (id) {
    await requireOwned(firms, organizationId, id, 'Firma');
    await db
      .update(firms)
      .set({
        name,
        expenseAllocation,
        active: requireBoolean(input.active, true),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(firms.id, id), eq(firms.organizationId, organizationId)));
    return { id };
  }

  const rows = await db
    .insert(firms)
    .values({
      organizationId,
      name,
      expenseAllocation,
      active: requireBoolean(input.active, true),
      sortOrder:
        typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(firms, organizationId),
    })
    .returning({ id: firms.id });
  return { id: rows[0]!.id };
}

export async function deleteFirm(organizationId: string, id: string): Promise<{ name: string }> {
  const current = await requireOwned(firms, organizationId, id, 'Firma');

  const usedByPoint = await db
    .select({ id: points.id })
    .from(points)
    .where(and(eq(points.organizationId, organizationId), eq(points.firmId, id)))
    .limit(1);
  if (usedByPoint.length > 0) {
    throw new AppError(
      'CONFLICT',
      'Avval bu firmaga tegishli savdo nuqtalarini o‘chiring yoki boshqa firmaga o‘tkazing',
    );
  }
  if (await isUsedLive(organizationId, eq(transactions.firmId, id))) throw usageError('firma');

  await detachDeleted(organizationId, transactions.firmId, id);
  await db.delete(firms).where(and(eq(firms.id, id), eq(firms.organizationId, organizationId)));
  return { name: current.name };
}

// ---------------------------------------------------------------------------
// Hisoblar
// ---------------------------------------------------------------------------

/**
 * «Qayerga tushadi» ni tekshiradi va qaytaradi.
 *
 * Qoidalar ataylab qattiq: kanal zanjiri yoki valyutasi boshqa kanal balansni
 * jimgina buzadi, va buni oylar o'tib payqash mumkin.
 */
async function resolveSettlesInto(
  organizationId: string,
  selfId: string | null,
  raw: unknown,
  currency: string,
): Promise<string | null> {
  const targetId = optionalId(raw, 'settlesIntoId');
  if (!targetId) return null;
  if (selfId && targetId === selfId) {
    throw validationError('Kassa o‘z-o‘ziga tushmaydi', 'settlesIntoId');
  }

  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, targetId), eq(accounts.organizationId, organizationId)))
    .limit(1);
  const target = rows[0];
  if (!target) throw validationError('Bunday kassa yo‘q', 'settlesIntoId');

  if (target.settlesIntoId) {
    throw validationError(
      `«${target.name}» ning o‘zi boshqa kassaga tushadi — zanjir qilib bo‘lmaydi. Oxirgi kassani tanlang.`,
      'settlesIntoId',
    );
  }
  if (target.currency.toUpperCase() !== currency.toUpperCase()) {
    throw validationError(
      `Valyutalar bir xil bo‘lishi kerak: «${target.name}» — ${target.currency}.`,
      'settlesIntoId',
    );
  }

  // Bu hisobga boshqalar tushayotgan bo'lsa, uning o'zi kanalga aylanolmaydi.
  if (selfId) {
    const dependants = await db
      .select({ name: accounts.name })
      .from(accounts)
      .where(and(eq(accounts.organizationId, organizationId), eq(accounts.settlesIntoId, selfId)))
      .limit(1);
    const first = dependants[0];
    if (first) {
      throw validationError(
        `Bu kassaga «${first.name}» tushadi — avval o‘shani boshqa kassaga yo‘naltiring.`,
        'settlesIntoId',
      );
    }
  }

  return targetId;
}

export async function saveAccount(organizationId: string, input: AccountInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const currency = requireCurrency(input.currency);
  const id = input.id ? requireId(input.id, 'id') : null;
  const current = id ? await requireOwned(accounts, organizationId, id, 'Hisob') : null;

  // Berilmagan maydon o'zgarmaydi: eski klient yuborgan so'rov jimgina
  // kanal ulanishini uzib qo'ymasligi kerak.
  const settlesIntoId = await resolveSettlesInto(
    organizationId,
    id,
    input.settlesIntoId === undefined ? current?.settlesIntoId : input.settlesIntoId,
    currency,
  );
  const usage = requireEnum(input.usage ?? current?.usage ?? 'both', ACCOUNT_USAGES, 'usage');

  await assertNameFree(accounts, organizationId, name, id, 'kassa', input.allowSimilar === true);

  if (id && current) {
    // Valyutani o'zgartirish mavjud qoldiqni ma'nosiz qilib qo'yadi.
    if (current.currency !== currency) {
      const used = await isUsed(
        organizationId,
        or(eq(transactions.accountId, id), eq(transactions.counterAccountId, id))!,
      );
      if (used) {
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
        settlesIntoId,
        usage,
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(accounts.id, id), eq(accounts.organizationId, organizationId)));
    return { id };
  }

  const rows = await db
    .insert(accounts)
    .values({
      organizationId,
      name,
      currency,
      active: requireBoolean(input.active, true),
      showInBalance: requireBoolean(input.showInBalance, true),
      settlesIntoId,
      usage,
      sortOrder:
        typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(accounts, organizationId),
    })
    .returning({ id: accounts.id });
  return { id: rows[0]!.id };
}

export async function deleteAccount(organizationId: string, id: string): Promise<{ name: string }> {
  const current = await requireOwned(accounts, organizationId, id, 'Hisob');

  // Bunga tushadigan kanal qolgan bo'lsa, o'chirish ularni yetim qoldiradi.
  const dependants = await db
    .select({ name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.organizationId, organizationId), eq(accounts.settlesIntoId, id)))
    .limit(1);
  const first = dependants[0];
  if (first) {
    throw validationError(
      `Bu hisobga «${first.name}» tushadi — avval o‘shani o‘chiring yoki yo‘naltiring.`,
      'id',
    );
  }

  const used = await isUsed(
    organizationId,
    or(
      eq(transactions.accountId, id),
      eq(transactions.counterAccountId, id),
      eq(transactions.channelId, id),
    )!,
  );
  if (used) throw usageError('hisob');
  await db.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.organizationId, organizationId)));
  return { name: current.name };
}

// ---------------------------------------------------------------------------
// Savdo nuqtalari
// ---------------------------------------------------------------------------

export async function savePoint(organizationId: string, input: PointInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const firmId = optionalId(input.firmId, 'firma');
  const id = input.id ? requireId(input.id, 'id') : null;

  if (firmId) {
    const firm = await db
      .select({ id: firms.id })
      .from(firms)
      .where(and(eq(firms.id, firmId), eq(firms.organizationId, organizationId)))
      .limit(1);
    if (firm.length === 0) throw validationError('Bunday firma yo‘q', 'firmId');
  }

  await assertNameFree(points, organizationId, name, id, 'savdo nuqtasi', input.allowSimilar === true);

  if (id) {
    await requireOwned(points, organizationId, id, 'Savdo nuqtasi');
    await db
      .update(points)
      .set({
        name,
        firmId,
        active: requireBoolean(input.active, true),
        excludeFromRevenue: requireBoolean(input.excludeFromRevenue, false),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(points.id, id), eq(points.organizationId, organizationId)));
    return { id };
  }

  const rows = await db
    .insert(points)
    .values({
      organizationId,
      name,
      firmId,
      active: requireBoolean(input.active, true),
      excludeFromRevenue: requireBoolean(input.excludeFromRevenue, false),
      sortOrder:
        typeof input.sortOrder === 'number' ? input.sortOrder : await nextSortOrder(points, organizationId),
    })
    .returning({ id: points.id });
  return { id: rows[0]!.id };
}

export async function deletePoint(organizationId: string, id: string): Promise<{ name: string }> {
  const current = await requireOwned(points, organizationId, id, 'Savdo nuqtasi');
  if (await isUsedLive(organizationId, eq(transactions.pointId, id))) throw usageError('savdo nuqtasi');
  await detachDeleted(organizationId, transactions.pointId, id);
  await db.delete(points).where(and(eq(points.id, id), eq(points.organizationId, organizationId)));
  return { name: current.name };
}

// ---------------------------------------------------------------------------
// Kategoriyalar
// ---------------------------------------------------------------------------

export async function saveCategory(organizationId: string, input: CategoryInput): Promise<{ id: string }> {
  const name = requireString(input.name, 'nom', { min: LIMITS.nameMin, max: LIMITS.nameMax });
  const kind = requireEnum(input.kind, CATEGORY_KINDS, 'kind');
  const id = input.id ? requireId(input.id, 'id') : null;
  // Faqat ma'lum ikonka nomi saqlanadi; bo'sh — avtomatik.
  const icon =
    typeof input.icon === 'string' && /^[a-z]{2,20}$/.test(input.icon)
      ? input.icon
      : input.icon === undefined
        ? undefined
        : null;

  await assertNameFree(categories, organizationId, name, id, 'kategoriya', input.allowSimilar === true);

  if (id) {
    await requireOwned(categories, organizationId, id, 'Kategoriya');
    await db
      .update(categories)
      .set({
        name,
        kind,
        ...(icon === undefined ? {} : { icon }),
        active: requireBoolean(input.active, true),
        ...(typeof input.sortOrder === 'number' ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(categories.id, id), eq(categories.organizationId, organizationId)));
    return { id };
  }

  const rows = await db
    .insert(categories)
    .values({
      organizationId,
      name,
      kind,
      icon: icon ?? null,
      active: requireBoolean(input.active, true),
      sortOrder:
        typeof input.sortOrder === 'number'
          ? input.sortOrder
          : await nextSortOrder(categories, organizationId),
    })
    .returning({ id: categories.id });
  return { id: rows[0]!.id };
}

export async function deleteCategory(organizationId: string, id: string): Promise<{ name: string }> {
  const current = await requireOwned(categories, organizationId, id, 'Kategoriya');
  const [{ used = 0 } = {}] = await db
    .select({ used: sql<number>`count(*)::int` })
    .from(transactions)
    .where(
      and(
        eq(transactions.organizationId, organizationId),
        isNull(transactions.deletedAt),
        eq(transactions.categoryId, id),
      ),
    );
  if (used > 0) {
    throw new AppError(
      'CONFLICT',
      `«${current.name}» kategoriyasi ${used} ta yozuvda ishlatilgan (Kirim va Chiqim bo‘limlarini tekshiring). ` +
        'Ularni boshqa kategoriyaga o‘tkazing yoki kategoriyani "nofaol" qilib qo‘ying.',
    );
  }
  await detachDeleted(organizationId, transactions.categoryId, id);
  await db
    .delete(categories)
    .where(and(eq(categories.id, id), eq(categories.organizationId, organizationId)));
  return { name: current.name };
}

// ---------------------------------------------------------------------------
// Yangi tashkilot uchun boshlang'ich to'plam
// ---------------------------------------------------------------------------

/** Yangi tashkilotni ishlashga yaroqli minimal katalog bilan to'ldiradi. */
export async function seedDefaults(organizationId: string, baseCurrency: string): Promise<void> {
  const existing = await db
    .select({ id: firms.id })
    .from(firms)
    .where(eq(firms.organizationId, organizationId))
    .limit(1);
  if (existing.length > 0) return;

  const [firm] = await db
    .insert(firms)
    .values({ organizationId, name: 'Asosiy firma', expenseAllocation: 'proRataIncome', sortOrder: 10 })
    .returning({ id: firms.id });

  await db.insert(accounts).values([
    { organizationId, name: 'Naqd', currency: baseCurrency, sortOrder: 10 },
    { organizationId, name: 'Plastik', currency: baseCurrency, sortOrder: 20 },
    { organizationId, name: 'Bank hisobi', currency: baseCurrency, sortOrder: 30 },
    { organizationId, name: 'Dollar kassa', currency: 'USD', sortOrder: 40 },
  ]);

  await db.insert(categories).values([
    { organizationId, name: 'Savdo tushumi', kind: 'income', sortOrder: 10 },
    { organizationId, name: 'Ish haqi', kind: 'expense', sortOrder: 20 },
    { organizationId, name: 'Ijara', kind: 'expense', sortOrder: 30 },
    { organizationId, name: 'Tovar xaridi', kind: 'expense', sortOrder: 40 },
    { organizationId, name: 'Kommunal', kind: 'expense', sortOrder: 50 },
    { organizationId, name: 'Boshqa', kind: 'both', sortOrder: 60 },
  ]);

  if (firm) {
    await db.insert(points).values({ organizationId, name: 'Asosiy do‘kon', firmId: firm.id, sortOrder: 10 });
  }
}
