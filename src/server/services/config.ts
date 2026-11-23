/**
 * Ilova sozlamalari — `app_config` jadvalidagi kalit/qiymat juftliklari.
 * Barcha "sozlanuvchi" xatti-harakat shu yerdan boshqariladi.
 */

import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { appConfig } from '@/db/schema';
import type { AppConfig, ExpenseAllocation } from '@/shared/types';
import { EXPENSE_ALLOCATIONS } from '@/shared/types';
import { requireCurrency, requireInt, requireString } from '@/shared/validation';

export const DEFAULT_CONFIG: AppConfig = {
  baseCurrency: 'UZS',
  organizationName: 'Moliya-Pro',
  sessionTtlMinutes: 60 * 8,
  maxLoginAttempts: 5,
  loginLockoutMinutes: 15,
  maxTransactionAmount: 1_000_000_000,
  maxNoteLength: 500,
  sharedExpenseAllocation: 'proRataIncome',
  fxProvider: 'cbu.uz',
};

/** Eng katta ruxsat etilgan summa (asosiy birlikda): 1e12 × 1000 < 2^53. */
export const MAX_TRANSACTION_AMOUNT = 1_000_000_000_000;

const NUMERIC_KEYS = new Set<keyof AppConfig>([
  'sessionTtlMinutes',
  'maxLoginAttempts',
  'loginLockoutMinutes',
  'maxTransactionAmount',
  'maxNoteLength',
]);

/**
 * Sozlamalar HAR BIR TASHKILOT uchun alohida. Qisqa muddatli kesh — bir
 * so'rov davomida bir nechta servis uni qayta o'qimasligi uchun.
 */
const cache = new Map<string, { value: AppConfig; at: number }>();
const CACHE_MS = 10_000;

export async function getConfig(organizationId: string): Promise<AppConfig> {
  const cached = cache.get(organizationId);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;

  const rows = await db.select().from(appConfig).where(eq(appConfig.organizationId, organizationId));
  const config: AppConfig = { ...DEFAULT_CONFIG };

  for (const row of rows) {
    const key = row.key as keyof AppConfig;
    if (!(key in DEFAULT_CONFIG)) continue;
    if (NUMERIC_KEYS.has(key)) {
      const num = Number(row.value);
      if (Number.isFinite(num)) (config as unknown as Record<string, unknown>)[key] = num;
    } else if (row.value !== '') {
      (config as unknown as Record<string, unknown>)[key] = row.value;
    }
  }

  if (!(EXPENSE_ALLOCATIONS as readonly string[]).includes(config.sharedExpenseAllocation)) {
    config.sharedExpenseAllocation = DEFAULT_CONFIG.sharedExpenseAllocation;
  }
  if (!(config.maxTransactionAmount >= 1) || config.maxTransactionAmount > MAX_TRANSACTION_AMOUNT) {
    config.maxTransactionAmount = Math.min(Math.max(config.maxTransactionAmount || 0, 1), MAX_TRANSACTION_AMOUNT);
  }
    if (config.fxProvider !== 'cbu.uz' && config.fxProvider !== 'none') {
    config.fxProvider = DEFAULT_CONFIG.fxProvider;
  }

  cache.set(organizationId, { value: config, at: Date.now() });
  return config;
}

export function invalidateConfigCache(organizationId?: string): void {
  if (organizationId) cache.delete(organizationId);
  else cache.clear();
}

export async function saveConfig(organizationId: string, patch: Partial<AppConfig>): Promise<AppConfig> {
  const next: AppConfig = { ...(await getConfig(organizationId)) };

  if (patch.baseCurrency !== undefined) next.baseCurrency = requireCurrency(patch.baseCurrency, 'baseCurrency');
  if (patch.organizationName !== undefined) {
    next.organizationName = requireString(patch.organizationName, 'organizationName', { min: 1, max: 80 });
  }
  if (patch.sessionTtlMinutes !== undefined) {
    next.sessionTtlMinutes = requireInt(patch.sessionTtlMinutes, 'sessionTtlMinutes', 5, 60 * 24 * 7);
  }
  if (patch.maxLoginAttempts !== undefined) {
    next.maxLoginAttempts = requireInt(patch.maxLoginAttempts, 'maxLoginAttempts', 3, 50);
  }
  if (patch.loginLockoutMinutes !== undefined) {
    next.loginLockoutMinutes = requireInt(patch.loginLockoutMinutes, 'loginLockoutMinutes', 1, 24 * 60);
  }
  if (patch.maxTransactionAmount !== undefined) {
    // Minor birlikda (×100) ham `Number.MAX_SAFE_INTEGER` dan oshmasligi kerak.
    next.maxTransactionAmount = requireInt(patch.maxTransactionAmount, 'maxTransactionAmount', 1, MAX_TRANSACTION_AMOUNT);
  }
  if (patch.maxNoteLength !== undefined) {
    next.maxNoteLength = requireInt(patch.maxNoteLength, 'maxNoteLength', 0, 2000);
  }
  if (patch.sharedExpenseAllocation !== undefined) {
    const value = patch.sharedExpenseAllocation;
    next.sharedExpenseAllocation = (EXPENSE_ALLOCATIONS as readonly string[]).includes(value)
      ? (value as ExpenseAllocation)
      : DEFAULT_CONFIG.sharedExpenseAllocation;
  }
  if (patch.fxProvider !== undefined) {
    next.fxProvider = patch.fxProvider === 'none' ? 'none' : 'cbu.uz';
  }

  const rows = Object.entries(next).map(([key, value]) => ({
    organizationId,
    key,
    value: String(value),
  }));
  await db
    .insert(appConfig)
    .values(rows)
    .onConflictDoUpdate({
      target: [appConfig.organizationId, appConfig.key],
      set: { value: sql`excluded.value`, updatedAt: new Date() },
    });

  invalidateConfigCache(organizationId);
  return next;
}

/** Yangi tashkilot uchun standart sozlamalarni yozadi. */
export async function initializeConfig(organizationId: string, organizationName: string): Promise<void> {
  await saveConfig(organizationId, { ...DEFAULT_CONFIG, organizationName });
}

/** Tashkilot nomini `app_config` da ham yangilab qo'yadi. */
export async function renameInConfig(organizationId: string, name: string): Promise<void> {
  await db
    .insert(appConfig)
    .values({ organizationId, key: 'organizationName', value: name })
    .onConflictDoUpdate({
      target: [appConfig.organizationId, appConfig.key],
      set: { value: sql`excluded.value`, updatedAt: new Date() },
    });
  invalidateConfigCache(organizationId);
}
