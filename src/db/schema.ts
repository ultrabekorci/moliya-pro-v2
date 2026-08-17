/**
 * PostgreSQL sxemasi (Drizzle ORM).
 *
 * Google Sheets'dan farqli o'laroq bu yerda haqiqiy cheklovlar bor:
 * tashqi kalitlar, takrorlanmaslik indekslari va tranzaksiyalar. Ilgari
 * qo'lda tekshirilgan narsalarning bir qismini endi baza o'zi kafolatlaydi.
 */

import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Permissions } from '@/shared/types';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// Katalog
// ---------------------------------------------------------------------------

export const firms = pgTable(
  'firms',
  {
    id: id(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    expenseAllocation: text('expense_allocation').notNull().default('proRataIncome'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('firms_name_key').on(sql`lower(${table.name})`)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    active: boolean('active').notNull().default(true),
    showInBalance: boolean('show_in_balance').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('accounts_name_key').on(sql`lower(${table.name})`)],
);

export const points = pgTable(
  'points',
  {
    id: id(),
    name: text('name').notNull(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firms.id, { onDelete: 'restrict' }),
    active: boolean('active').notNull().default(true),
    excludeFromRevenue: boolean('exclude_from_revenue').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('points_name_key').on(sql`lower(${table.name})`),
    index('points_firm_idx').on(table.firmId),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: id(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('expense'),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('categories_name_key').on(sql`lower(${table.name})`)],
);

// ---------------------------------------------------------------------------
// Foydalanuvchilar va sessiyalar
// ---------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: id(),
    login: text('login').notNull(),
    displayName: text('display_name').notNull(),
    /** `scrypt` natijasi: `scrypt$N$r$p$salt$hash` */
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('viewer'),
    status: text('status').notNull().default('active'),
    permissions: jsonb('permissions').$type<Permissions>().notNull().default({}),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('users_login_key').on(sql`lower(${table.login})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** Tokenning SHA-256 xeshi — token o'zi bazada saqlanmaydi. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    userAgent: text('user_agent'),
  },
  (table) => [index('sessions_user_idx').on(table.userId), index('sessions_expires_idx').on(table.expiresAt)],
);

/** Muvaffaqiyatsiz login urinishlari — brute-force cheklovi uchun. */
export const loginAttempts = pgTable('login_attempts', {
  login: text('login').primaryKey(),
  attempts: integer('attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Tranzaksiyalar
// ---------------------------------------------------------------------------

export const transactions = pgTable(
  'transactions',
  {
    id: id(),
    batchId: uuid('batch_id').notNull(),
    date: date('date').notNull(),
    kind: text('kind').notNull(),

    firmId: uuid('firm_id').references(() => firms.id, { onDelete: 'restrict' }),
    pointId: uuid('point_id').references(() => points.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),

    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    /** Hisobning O'Z valyutasida, minor birlikda (tiyin/cent). */
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),

    counterAccountId: uuid('counter_account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    counterAmountMinor: bigint('counter_amount_minor', { mode: 'number' }),
    counterCurrency: text('counter_currency'),

    fxRate: doublePrecision('fx_rate').notNull().default(1),
    /** Hisobot valyutasidagi ekvivalent — faqat statistika uchun. */
    baseAmountMinor: bigint('base_amount_minor', { mode: 'number' }).notNull(),

    note: text('note').notNull().default(''),

    createdAt: createdAt(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('transactions_date_idx').on(table.date),
    index('transactions_batch_idx').on(table.batchId),
    index('transactions_kind_date_idx').on(table.kind, table.date),
    index('transactions_account_idx').on(table.accountId),
    index('transactions_live_idx').on(table.deletedAt),
  ],
);

// ---------------------------------------------------------------------------
// Valyuta kurslari, sozlamalar, audit
// ---------------------------------------------------------------------------

export const fxRates = pgTable(
  'fx_rates',
  {
    id: id(),
    date: date('date').notNull(),
    currency: text('currency').notNull(),
    rate: doublePrecision('rate').notNull(),
    source: text('source').notNull(),
    fetchedAt: createdAt(),
  },
  (table) => [uniqueIndex('fx_rates_date_currency_key').on(table.date, table.currency)],
);

export const appConfig = pgTable('app_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
});

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    at: createdAt(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userLogin: text('user_login').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    details: text('details').notNull().default(''),
  },
  (table) => [index('audit_at_idx').on(table.at)],
);

// ---------------------------------------------------------------------------
// Bog'lanishlar
// ---------------------------------------------------------------------------

export const firmsRelations = relations(firms, ({ many }) => ({
  points: many(points),
  transactions: many(transactions),
}));

export const pointsRelations = relations(points, ({ one, many }) => ({
  firm: one(firms, { fields: [points.firmId], references: [firms.id] }),
  transactions: many(transactions),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  account: one(accounts, { fields: [transactions.accountId], references: [accounts.id] }),
  point: one(points, { fields: [transactions.pointId], references: [points.id] }),
  category: one(categories, { fields: [transactions.categoryId], references: [categories.id] }),
  firm: one(firms, { fields: [transactions.firmId], references: [firms.id] }),
}));

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
}));

export type FirmRow = typeof firms.$inferSelect;
export type AccountRow = typeof accounts.$inferSelect;
export type PointRow = typeof points.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;
export type FxRateRow = typeof fxRates.$inferSelect;
export type AuditRow = typeof auditLog.$inferSelect;
