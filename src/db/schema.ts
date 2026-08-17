/**
 * PostgreSQL sxemasi (Drizzle ORM).
 *
 * Tizim KO'P-TASHKILOTLI (multi-tenant): har bir moliyaviy yozuv aniq bir
 * tashkilotga tegishli va `organization_id` orqali ajratiladi. Bitta odam
 * bir nechta tashkilotga a'zo bo'lishi mumkin — huquqlari har birida alohida
 * (`organization_members`).
 *
 * Hisob (`users`) tashkilotdan mustaqil: unda email/parol va ulangan
 * kirish usullari (`identities`) saqlanadi.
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
  primaryKey,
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
// Hisoblar va kirish usullari
// ---------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: id(),
    /** Yangi hisoblar uchun asosiy identifikator. */
    email: text('email'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    /** Eski (email'siz) hisoblar uchun foydalanuvchi nomi. */
    login: text('login'),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    /** `null` — faqat Google/Telegram orqali kiradigan hisob. */
    passwordHash: text('password_hash'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('users_email_key').on(sql`lower(${table.email})`),
    uniqueIndex('users_login_key').on(sql`lower(${table.login})`),
  ],
);

/** Tashqi provayder bilan bog'lanish (Google, Telegram). */
export const identities = pgTable(
  'identities',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    /** Provayderdagi barqaror identifikator (Google `sub`, Telegram `id`). */
    providerAccountId: text('provider_account_id').notNull(),
    email: text('email'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('identities_provider_account_key').on(table.provider, table.providerAccountId),
    index('identities_user_idx').on(table.userId),
  ],
);

/** Email tasdiqlash va parolni tiklash tokenlari (xesh ko'rinishida). */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `verify_email` | `reset_password` */
    kind: text('kind').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('auth_tokens_hash_key').on(table.tokenHash),
    index('auth_tokens_user_idx').on(table.userId, table.kind),
  ],
);

/** OAuth oqimining qisqa umrli holati (CSRF himoyasi + PKCE). */
export const authStates = pgTable('auth_states', {
  state: text('state').primaryKey(),
  provider: text('provider').notNull(),
  codeVerifier: text('code_verifier').notNull(),
  redirectTo: text('redirect_to'),
  /** Taklif havolasi orqali kelgan bo'lsa — o'sha taklif tokeni. */
  inviteToken: text('invite_token'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    /** Tokenning SHA-256 xeshi — token o'zi bazada saqlanmaydi. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hozir ochilgan tashkilot. A'zolik bekor qilinsa `null` bo'ladi. */
    activeOrganizationId: uuid('active_organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (table) => [index('sessions_user_idx').on(table.userId), index('sessions_expires_idx').on(table.expiresAt)],
);

/** Muvaffaqiyatsiz login urinishlari — brute-force cheklovi uchun. */
export const loginAttempts = pgTable('login_attempts', {
  /** Email yoki login (kichik harflarda). */
  identifier: text('identifier').primaryKey(),
  attempts: integer('attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Tashkilotlar
// ---------------------------------------------------------------------------

export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('organizations_slug_key').on(sql`lower(${table.slug})`)],
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('viewer'),
    status: text('status').notNull().default('active'),
    permissions: jsonb('permissions').$type<Permissions>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('organization_members_key').on(table.organizationId, table.userId),
    index('organization_members_user_idx').on(table.userId),
  ],
);

export const organizationInvites = pgTable(
  'organization_invites',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull().default('operator'),
    permissions: jsonb('permissions').$type<Permissions>().notNull().default({}),
    tokenHash: text('token_hash').notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('organization_invites_hash_key').on(table.tokenHash),
    index('organization_invites_org_idx').on(table.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// Katalog — barchasi tashkilotga tegishli
// ---------------------------------------------------------------------------

const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });

export const firms = pgTable(
  'firms',
  {
    id: id(),
    organizationId: orgId(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    expenseAllocation: text('expense_allocation').notNull().default('proRataIncome'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('firms_name_key').on(table.organizationId, sql`lower(${table.name})`)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    organizationId: orgId(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    active: boolean('active').notNull().default(true),
    showInBalance: boolean('show_in_balance').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('accounts_name_key').on(table.organizationId, sql`lower(${table.name})`)],
);

export const points = pgTable(
  'points',
  {
    id: id(),
    organizationId: orgId(),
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
    uniqueIndex('points_name_key').on(table.organizationId, sql`lower(${table.name})`),
    index('points_firm_idx').on(table.firmId),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: id(),
    organizationId: orgId(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('expense'),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('categories_name_key').on(table.organizationId, sql`lower(${table.name})`)],
);

// ---------------------------------------------------------------------------
// Tranzaksiyalar
// ---------------------------------------------------------------------------

export const transactions = pgTable(
  'transactions',
  {
    id: id(),
    organizationId: orgId(),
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
    index('transactions_org_date_idx').on(table.organizationId, table.date),
    index('transactions_batch_idx').on(table.batchId),
    index('transactions_org_kind_date_idx').on(table.organizationId, table.kind, table.date),
    index('transactions_account_idx').on(table.accountId),
    index('transactions_live_idx').on(table.deletedAt),
  ],
);

// ---------------------------------------------------------------------------
// Kurslar, sozlamalar, audit
// ---------------------------------------------------------------------------

/** Kurslar barcha tashkilotlar uchun umumiy — bu ochiq ma'lumot. */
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

export const appConfig = pgTable(
  'app_config',
  {
    organizationId: orgId(),
    key: text('key').notNull(),
    value: text('value').notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.key] })],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    organizationId: orgId(),
    at: createdAt(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userLogin: text('user_login').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    details: text('details').notNull().default(''),
  },
  (table) => [index('audit_org_at_idx').on(table.organizationId, table.at)],
);

// ---------------------------------------------------------------------------
// Bog'lanishlar
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  identities: many(identities),
  memberships: many(organizationMembers),
}));

export const organizationsRelations = relations(organizations, ({ many }) => ({
  members: many(organizationMembers),
  firms: many(firms),
}));

export const organizationMembersRelations = relations(organizationMembers, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationMembers.organizationId],
    references: [organizations.id],
  }),
  user: one(users, { fields: [organizationMembers.userId], references: [users.id] }),
}));

export const pointsRelations = relations(points, ({ one }) => ({
  firm: one(firms, { fields: [points.firmId], references: [firms.id] }),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  account: one(accounts, { fields: [transactions.accountId], references: [accounts.id] }),
  point: one(points, { fields: [transactions.pointId], references: [points.id] }),
  category: one(categories, { fields: [transactions.categoryId], references: [categories.id] }),
  firm: one(firms, { fields: [transactions.firmId], references: [firms.id] }),
}));

export type UserRow = typeof users.$inferSelect;
export type IdentityRow = typeof identities.$inferSelect;
export type OrganizationRow = typeof organizations.$inferSelect;
export type MemberRow = typeof organizationMembers.$inferSelect;
export type InviteRow = typeof organizationInvites.$inferSelect;
export type FirmRow = typeof firms.$inferSelect;
export type AccountRow = typeof accounts.$inferSelect;
export type PointRow = typeof points.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;
export type FxRateRow = typeof fxRates.$inferSelect;
export type AuditRow = typeof auditLog.$inferSelect;
