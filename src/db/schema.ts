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
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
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
    /**
     * To'ldirilgan bo'lsa bu HISOB emas, KANAL: puli shu yerda turmaydi,
     * ko'rsatilgan hisobga tushadi (Uzcard/Humo/Perechisleniya → Bank).
     * Kanalning o'z balansi bo'lmaydi va u kanalga ulanmaydi — zanjir yo'q.
     */
    settlesIntoId: uuid('settles_into_id').references((): AnyPgColumn => accounts.id, {
      onDelete: 'restrict',
    }),
    /**
     * Qaysi formada ko'rinadi: `income` | `expense` | `both`. Kirim va chiqim
     * yo'llari bir xil emas — pul Uzcard orqali KELADI, lekin Uzcard orqali
     * CHIQMAYDI: chiqim to'g'ridan-to'g'ri Bankdan bo'ladi.
     */
    usage: text('usage').notNull().default('both'),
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
    /**
     * Firma IXTIYORIY. Ba'zi nuqtalar hech qaysi firmaga tegishli emas
     * (umumiy kassa, direktor xarajati) — ularning chiqimi «umumiy» bo'lib,
     * sozlamadagi qoidaga ko'ra firmalar orasida taqsimlanadi.
     */
    firmId: uuid('firm_id').references(() => firms.id, { onDelete: 'restrict' }),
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
    /** Ikonka nomi (`tag`, `users`…). `null` — nomiga qarab avtomatik. */
    icon: text('icon'),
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

    /** DOIM haqiqiy hisob — pul aynan shu yerda turadi. Balans shundan. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    /**
     * Pul qaysi yo'l bilan kelgani/ketgani (Uzcard, Humo, Perechisleniya).
     * `null` — foydalanuvchi hisobning o'zini tanlagan. Balansga ta'sir
     * qilmaydi, faqat «qancha qaysi kanal orqali» savoliga javob beradi.
     */
    channelId: uuid('channel_id').references(() => accounts.id, { onDelete: 'restrict' }),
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
// Oylik (ish haqi)
// ---------------------------------------------------------------------------

/**
 * Oylik oladigan xodim. Bu ilova FOYDALANUVCHISI emas — ro'yxatdagi
 * odamlarning ko'pi tizimga umuman kirmaydi.
 *
 * `kind`:
 *   `percent` — summa har oy qo'lda kiritiladi (o'qituvchilar foizi);
 *   `fixed`   — `baseSalaryMinor` oylik jadvalga o'zi tushadi, ustiga bonus.
 */
export const employees = pgTable(
  'employees',
  {
    id: id(),
    organizationId: orgId(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('fixed'),
    /** Hisobot valyutasida, minor birlikda. `percent` uchun ishlatilmaydi. */
    baseSalaryMinor: bigint('base_salary_minor', { mode: 'number' }).notNull().default(0),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('employees_name_key').on(table.organizationId, sql`lower(${table.name})`)],
);

/** Ushlab qolish turi: avans, plastik, qarzdorlik… — har tashkilot o'zi belgilaydi. */
export const deductionTypes = pgTable(
  'deduction_types',
  {
    id: id(),
    organizationId: orgId(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('deduction_types_name_key').on(table.organizationId, sql`lower(${table.name})`)],
);

/** Bir oyning oylik jadvali. Excel'dagi bitta list shunga to'g'ri keladi. */
export const payrolls = pgTable(
  'payrolls',
  {
    id: id(),
    organizationId: orgId(),
    /** `YYYY-MM`. */
    period: text('period').notNull(),
    /** `draft` — tahrirlanadi, `closed` — yopilgan. */
    status: text('status').notNull().default('draft'),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [uniqueIndex('payrolls_period_key').on(table.organizationId, table.period)],
);

/** Jadvaldagi bitta satr — bitta xodim. */
export const payrollLines = pgTable(
  'payroll_lines',
  {
    id: id(),
    payrollId: uuid('payroll_id')
      .notNull()
      .references(() => payrolls.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'restrict' }),
    note: text('note').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('payroll_lines_employee_key').on(table.payrollId, table.employeeId),
    index('payroll_lines_payroll_idx').on(table.payrollId),
  ],
);

/**
 * Hisoblangan summa. Bir satrda bir nechta bo'lishi mumkin — o'qituvchiga
 * eski oy uchun kelgan to'lov alohida qator bo'lib turadi (`period`).
 */
export const payrollEarnings = pgTable(
  'payroll_earnings',
  {
    id: id(),
    lineId: uuid('line_id')
      .notNull()
      .references(() => payrollLines.id, { onDelete: 'cascade' }),
    /** Qaysi oy uchun: `YYYY-MM`. */
    period: text('period').notNull(),
    /** `salary` yoki `bonus`. */
    kind: text('kind').notNull().default('salary'),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull().default(0),
    note: text('note').notNull().default(''),
  },
  (table) => [index('payroll_earnings_line_idx').on(table.lineId)],
);

/** Ushlab qolish: satr × tur. */
export const payrollDeductions = pgTable(
  'payroll_deductions',
  {
    id: id(),
    lineId: uuid('line_id')
      .notNull()
      .references(() => payrollLines.id, { onDelete: 'cascade' }),
    deductionTypeId: uuid('deduction_type_id')
      .notNull()
      .references(() => deductionTypes.id, { onDelete: 'restrict' }),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull().default(0),
  },
  (table) => [
    uniqueIndex('payroll_deductions_key').on(table.lineId, table.deductionTypeId),
    index('payroll_deductions_line_idx').on(table.lineId),
  ],
);

/**
 * To'lov. `batchId` — kassadan yaratilgan chiqim yozuvi; to'lov o'chirilsa
 * o'sha yozuv ham yumshoq o'chiriladi, aks holda pul ikki marta hisoblanardi.
 */
export const payrollPayments = pgTable(
  'payroll_payments',
  {
    id: id(),
    lineId: uuid('line_id')
      .notNull()
      .references(() => payrollLines.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id'),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [index('payroll_payments_line_idx').on(table.lineId)],
);

export type EmployeeRow = typeof employees.$inferSelect;
export type DeductionTypeRow = typeof deductionTypes.$inferSelect;
export type PayrollRow = typeof payrolls.$inferSelect;
export type PayrollLineRow = typeof payrollLines.$inferSelect;
export type PayrollEarningRow = typeof payrollEarnings.$inferSelect;
export type PayrollDeductionRow = typeof payrollDeductions.$inferSelect;
export type PayrollPaymentRow = typeof payrollPayments.$inferSelect;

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

/**
 * Qo'lda kiritilgan kurslar — HAR BIR TASHKILOTNIKI alohida.
 *
 * `fx_rates` rasmiy manbadan olingan umumiy kesh; unga tashkilot yoza
 * olmaydi, aks holda bitta tashkilot hammaning kursini buzib qo'yardi.
 */
export const fxManualRates = pgTable(
  'fx_manual_rates',
  {
    organizationId: orgId(),
    date: date('date').notNull(),
    currency: text('currency').notNull(),
    rate: doublePrecision('rate').notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.date, table.currency] })],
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

// ---------------------------------------------------------------------------
// Qarzlar
// ---------------------------------------------------------------------------

/**
 * Qarz majburiyati — ikkala yo'nalishda.
 *
 * Bank krediti ham, tanishdan olingan pul ham, birovga berilgan qarz ham
 * bitta shakl: kimdir pul bergan, asosiy summa bor, to'lovlar bor, qoldiq
 * bor. Kredit shu shaklning foizi va muddati bor turi, xolos — alohida
 * jadval qilish ikki joyda bir xil mantiqni takrorlashga olib kelardi va
 * bir xil summa ikki joyda turib qolishini yashirardi.
 *
 * `counterparty` erkin matn: kodda bank va odam farqlanmaydi.
 */
export const debts = pgTable(
  'debts',
  {
    id: id(),
    organizationId: orgId(),
    /** `payable` — biz qarzdormiz, `receivable` — bizga qarzdor. */
    direction: text('direction').notNull().default('payable'),
    /** Kim: bank, tashkilot yoki odam. */
    counterparty: text('counterparty').notNull().default(''),
    name: text('name').notNull(),
    /** Shartnoma raqami — bankda kerak, odamda odatda bo'sh. */
    contractNumber: text('contract_number').notNull().default(''),
    firmId: uuid('firm_id').references(() => firms.id, { onDelete: 'restrict' }),
    currency: text('currency').notNull(),
    principalMinor: bigint('principal_minor', { mode: 'number' }).notNull(),
    /** Muddat oyda. Nol — muddat belgilanmagan (oddiy qarzda odatiy hol). */
    termMonths: integer('term_months').notNull().default(0),
    startDate: date('start_date').notNull(),
    /** Qaytarish sanasi. Muddat oyda berilgan bo'lsa bo'sh qolishi mumkin. */
    dueDate: date('due_date'),
    /** «Bu oyga reja» — qancha to'lash niyati bor. Nol — reja yo'q. */
    monthlyPlanMinor: bigint('monthly_plan_minor', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('active'),
    note: text('note').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [index('debts_org_idx').on(table.organizationId, table.direction, table.sortOrder)],
);

/**
 * Qarz bo'yicha to'lov.
 *
 * Uch qismi alohida: asosiy qarz qarzni kamaytiradi, foiz va penya esa
 * xarajat. Oddiy qarzda oxirgi ikkisi nol bo'lib qolaveradi.
 *
 * `batchId` — kassadagi yozuv bilan bog'lanish. Yo'nalishga qarab u kirim
 * yoki chiqim bo'ladi: qarzni to'lasak pul chiqadi, bizga to'lashsa kiradi.
 */
export const debtPayments = pgTable(
  'debt_payments',
  {
    id: id(),
    debtId: uuid('debt_id')
      .notNull()
      .references(() => debts.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    principalMinor: bigint('principal_minor', { mode: 'number' }).notNull().default(0),
    interestMinor: bigint('interest_minor', { mode: 'number' }).notNull().default(0),
    penaltyMinor: bigint('penalty_minor', { mode: 'number' }).notNull().default(0),
    batchId: uuid('batch_id'),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [index('debt_payments_debt_idx').on(table.debtId, table.date)],
);

export type DebtRow = typeof debts.$inferSelect;
export type DebtPaymentRow = typeof debtPayments.$inferSelect;

// ---------------------------------------------------------------------------
// Telegram bot orqali kirish
// ---------------------------------------------------------------------------

/**
 * Telegram orqali kirish urinishi (bot havolasi yo'li).
 *
 * Login Widget odamdan telefon raqamini so'raydi va tasdiq xabarini
 * Telegram o'zi yuboradi — o'sha xabar yetib bormasa kirish umuman
 * imkonsiz va sababini bilib bo'lmaydi. Bot havolasi teskari ishlaydi:
 * odam botni O'ZI ochadi, ya'ni «xabar kelmadi» degan holat yo'q.
 *
 * Qatorlar qisqa umr ko'radi (10 daqiqa) va ishlatilgach o'chiriladi.
 */
export const telegramLogins = pgTable(
  'telegram_logins',
  {
    /** `t.me/bot?start=` havolasidagi qiymat — Telegramga shu ketadi. */
    linkCode: text('link_code').primaryKey(),
    /**
     * Faqat brauzerda qoladi, havolaga tushmaydi. Shu tufayli havolani
     * ko'rib qolgan odam tayyor sessiyani o'zlashtira olmaydi.
     */
    pollKey: text('poll_key').notNull(),
    /**
     * To'rt raqam: brauzerda ham, botdagi xabarda ham ko'rinadi. Odam
     * o'zi boshlamagan kirishni shu yerda payqaydi.
     */
    confirmCode: text('confirm_code').notNull(),
    inviteToken: text('invite_token'),
    /** Tasdiqlangandan keyin to'ladi. */
    telegramId: text('telegram_id'),
    displayName: text('display_name'),
    photoUrl: text('photo_url'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [index('telegram_logins_expiry_idx').on(table.expiresAt)],
);

export type TelegramLoginRow = typeof telegramLogins.$inferSelect;
