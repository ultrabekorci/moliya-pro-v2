/**
 * Dashboard statistikasi — sof funksiyalar (test bilan qoplangan).
 *
 * v1 da firma nomi savdo nuqtasi matni ichidan qidirilardi
 * (`pointName.includes("SMARTMIZ")`) va "e'tiborga olinmaydigan" nuqtalar
 * ro'yxati kodga qotirib yozilgan edi. Endi hammasi katalogdan keladi:
 *   - nuqta → firma bog'lanishi `Point.firmId` orqali,
 *   - daromaddan chiqarib tashlash `Point.excludeFromRevenue` bayrog'i orqali,
 *   - umumiy xarajatlarni taqsimlash usuli `AppConfig.sharedExpenseAllocation` orqali.
 */

import { allocateMinor } from './money';
import { addMonths, endOfMonth, maxIso, minIso, shouldGroupMonthly, startOfMonth, trendKey } from './dates';
import type {
  Account,
  Category,
  DashboardStats,
  DateRange,
  ExpenseAllocation,
  Firm,
  FirmCard,
  FirmReport,
  MinorUnits,
  NamedTotal,
  PeriodTotals,
  Point,
  ReportColumn,
  Transaction,
  TrendPoint,
} from './types';

export interface StatsContext {
  firms: readonly Firm[];
  points: readonly Point[];
  categories: readonly Category[];
  accounts: readonly Account[];
  baseCurrency: string;
  sharedExpenseAllocation: ExpenseAllocation;
}

export interface StatsQuery {
  range: DateRange;
  /** `null` — barcha firmalar bo'yicha umumiy. */
  firmId: string | null;
}

interface Indexed {
  pointById: Map<string, Point>;
  firmById: Map<string, Firm>;
  categoryById: Map<string, Category>;
  accountById: Map<string, Account>;
}

function index(context: StatsContext): Indexed {
  return {
    pointById: new Map(context.points.map((p) => [p.id, p])),
    firmById: new Map(context.firms.map((f) => [f.id, f])),
    categoryById: new Map(context.categories.map((c) => [c.id, c])),
    accountById: new Map(context.accounts.map((a) => [a.id, a])),
  };
}

/** Tranzaksiya qaysi firmaga tegishli: avval nuqta orqali, keyin bevosita maydon orqali. */
export function firmOf(tx: Transaction, pointById: ReadonlyMap<string, Point>): string | null {
  if (tx.pointId) {
    const point = pointById.get(tx.pointId);
    if (point?.firmId) return point.firmId;
  }
  return tx.firmId ?? null;
}

function countsAsRevenue(tx: Transaction, pointById: ReadonlyMap<string, Point>): boolean {
  if (tx.kind !== 'income') return false;
  if (!tx.pointId) return true;
  const point = pointById.get(tx.pointId);
  return point ? !point.excludeFromRevenue : true;
}

function bump(map: Map<string, MinorUnits>, key: string, amount: MinorUnits): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

function toNamedTotals(
  totals: ReadonlyMap<string, MinorUnits>,
  nameOf: (id: string) => string,
): NamedTotal[] {
  return Array.from(totals.entries())
    .map(([id, totalMinor]) => ({ id, name: nameOf(id), totalMinor }))
    .filter((entry) => entry.totalMinor !== 0)
    .sort((a, b) => b.totalMinor - a.totalMinor);
}

/**
 * Umumiy (firmaga bevosita bog'lanmagan) xarajatlarni firmalar bo'yicha taqsimlaydi.
 * Qaytadigan qiymatlar yig'indisi har doim `totalShared` ga teng (yaxlitlash qoldig'i yo'qolmaydi).
 */
export function allocateSharedExpense(
  totalShared: MinorUnits,
  firmIds: readonly string[],
  incomeByFirm: ReadonlyMap<string, MinorUnits>,
  mode: ExpenseAllocation,
): Map<string, MinorUnits> {
  const result = new Map<string, MinorUnits>();
  if (firmIds.length === 0 || totalShared === 0 || mode === 'direct') return result;

  const weights =
    mode === 'equal' ? firmIds.map(() => 1) : firmIds.map((id) => Math.max(incomeByFirm.get(id) ?? 0, 0));

  const hasWeight = weights.some((w) => w > 0);
  const parts = allocateMinor(totalShared, hasWeight ? weights : firmIds.map(() => 1));
  firmIds.forEach((id, i) => result.set(id, parts[i] ?? 0));
  return result;
}

interface Aggregate {
  totals: PeriodTotals;
  trend: Map<string, { incomeMinor: MinorUnits; expenseMinor: MinorUnits }>;
  byFirm: Map<string, MinorUnits>;
  byPoint: Map<string, MinorUnits>;
  byCategory: Map<string, MinorUnits>;
  byAccount: Map<string, MinorUnits>;
  count: number;
}

function aggregate(
  transactions: readonly Transaction[],
  context: StatsContext,
  query: StatsQuery,
  idx: Indexed,
  monthly: boolean,
): Aggregate {
  const inRange = transactions.filter(
    (tx) => !tx.deletedAt && tx.date >= query.range.start && tx.date <= query.range.end,
  );

  // 1-bosqich: daromadni firmalar bo'yicha yig'amiz (taqsimlash ulushlari uchun kerak).
  const incomeByFirm = new Map<string, MinorUnits>();
  for (const tx of inRange) {
    if (!countsAsRevenue(tx, idx.pointById)) continue;
    const firmId = firmOf(tx, idx.pointById);
    if (firmId) bump(incomeByFirm, firmId, tx.baseAmountMinor);
  }

  // 2-bosqich: umumiy xarajatlar summasi va ularning taqsimoti.
  const activeFirmIds = context.firms.filter((f) => f.active).map((f) => f.id);
  let sharedExpenseTotal = 0;
  for (const tx of inRange) {
    if (tx.kind !== 'expense') continue;
    if (firmOf(tx, idx.pointById) === null) sharedExpenseTotal += tx.baseAmountMinor;
  }
  const sharedShare = allocateSharedExpense(
    sharedExpenseTotal,
    activeFirmIds,
    incomeByFirm,
    context.sharedExpenseAllocation,
  );
  const sharedRatio =
    sharedExpenseTotal > 0 ? (sharedShare.get(query.firmId ?? '') ?? 0) / sharedExpenseTotal : 0;

  const result: Aggregate = {
    totals: { incomeMinor: 0, expenseMinor: 0, profitMinor: 0 },
    trend: new Map(),
    byFirm: new Map(),
    byPoint: new Map(),
    byCategory: new Map(),
    byAccount: new Map(),
    count: 0,
  };

  const trendBump = (key: string, income: MinorUnits, expense: MinorUnits): void => {
    const entry = result.trend.get(key) ?? { incomeMinor: 0, expenseMinor: 0 };
    entry.incomeMinor += income;
    entry.expenseMinor += expense;
    result.trend.set(key, entry);
  };

  for (const tx of inRange) {
    if (tx.kind === 'transfer') continue; // O'tkazma na daromad, na xarajat.

    const firmId = firmOf(tx, idx.pointById);
    const key = trendKey(tx.date, monthly);

    if (tx.kind === 'income') {
      if (!countsAsRevenue(tx, idx.pointById)) continue;
      if (query.firmId !== null && firmId !== query.firmId) continue;

      result.totals.incomeMinor += tx.baseAmountMinor;
      result.count += 1;
      trendBump(key, tx.baseAmountMinor, 0);
      if (firmId) bump(result.byFirm, firmId, tx.baseAmountMinor);
      if (tx.pointId) bump(result.byPoint, tx.pointId, tx.baseAmountMinor);
      bump(result.byAccount, tx.accountId, tx.baseAmountMinor);
      continue;
    }

    // Xarajat
    let amount: MinorUnits;
    if (firmId === null) {
      if (query.firmId === null) {
        amount = tx.baseAmountMinor;
      } else {
        // Umumiy xarajatning shu firmaga to'g'ri keladigan ulushi.
        amount = Math.round(tx.baseAmountMinor * sharedRatio);
        if (amount === 0) continue;
      }
    } else {
      if (query.firmId !== null && firmId !== query.firmId) continue;
      amount = tx.baseAmountMinor;
    }

    result.totals.expenseMinor += amount;
    result.count += 1;
    trendBump(key, 0, amount);
    if (firmId) bump(result.byFirm, firmId, amount);
    if (tx.categoryId) bump(result.byCategory, tx.categoryId, amount);
  }

  result.totals.profitMinor = result.totals.incomeMinor - result.totals.expenseMinor;
  return result;
}

function trendToArray(trend: ReadonlyMap<string, { incomeMinor: MinorUnits; expenseMinor: MinorUnits }>): TrendPoint[] {
  return Array.from(trend.entries())
    .map(([key, value]) => ({ key, incomeMinor: value.incomeMinor, expenseMinor: value.expenseMinor }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export function computeDashboard(
  transactions: readonly Transaction[],
  context: StatsContext,
  query: StatsQuery,
  previousRange: DateRange,
): DashboardStats {
  const idx = index(context);
  const monthly = shouldGroupMonthly(query.range);

  const current = aggregate(transactions, context, query, idx, monthly);
  const previous = aggregate(
    transactions,
    context,
    { range: previousRange, firmId: query.firmId },
    idx,
    monthly,
  );

  const nameFrom = <T extends { name: string }>(map: ReadonlyMap<string, T>) => (id: string): string =>
    map.get(id)?.name ?? '—';

  // Firma kartalari uchun to'liq P&L — umumiy xarajat taqsimlangani bilan.
  // Hisobotdagi jadval bilan bir xil funksiyadan, ya'ni ikki joyda ikki xil
  // raqam chiqishi mumkin emas.
  const report = computeFirmReport(transactions, context, query.range);
  const firmCards: FirmCard[] = report.columns
    .filter((column) => query.firmId === null || column.id === query.firmId)
    .map((column) => ({
      id: column.id,
      name: column.name,
      incomeMinor: column.incomeMinor,
      expenseMinor: column.expenseMinor,
      profitMinor: column.profitMinor,
      marginPercent: column.marginPercent,
    }));

  return {
    baseCurrency: context.baseCurrency,
    current: current.totals,
    previous: previous.totals,
    trend: trendToArray(current.trend),
    byFirm: toNamedTotals(current.byFirm, nameFrom(idx.firmById)),
    byPoint: toNamedTotals(current.byPoint, nameFrom(idx.pointById)),
    byCategory: toNamedTotals(current.byCategory, nameFrom(idx.categoryById)),
    byAccount: toNamedTotals(current.byAccount, nameFrom(idx.accountById)),
    previousByPoint: toNamedTotals(previous.byPoint, nameFrom(idx.pointById)),
    previousByCategory: toNamedTotals(previous.byCategory, nameFrom(idx.categoryById)),
    firmCards,
    transactionCount: current.count,
  };
}

// ---------------------------------------------------------------------------
// Firmalar kesimidagi foyda va zarar
// ---------------------------------------------------------------------------

/** Firmasiz kirim/chiqim uchun ustun identifikatori. */
export const NO_FIRM = '__no_firm__';

function emptyColumn(id: string, name: string): ReportColumn {
  return {
    id,
    name,
    incomeMinor: 0,
    incomeByAccount: {},
    directExpenseMinor: 0,
    sharedExpenseMinor: 0,
    expenseMinor: 0,
    profitMinor: 0,
    marginPercent: null,
  };
}

function seal(column: ReportColumn): ReportColumn {
  column.expenseMinor = column.directExpenseMinor + column.sharedExpenseMinor;
  column.profitMinor = column.incomeMinor - column.expenseMinor;
  column.marginPercent = column.incomeMinor > 0 ? (column.profitMinor / column.incomeMinor) * 100 : null;
  return column;
}

/**
 * Firmalar kesimidagi foyda va zarar.
 *
 * Ikki narsa muhim:
 *  - «Jami» ustuni alohida hisoblanadi, ustunlarni qo'shib chiqarilmaydi —
 *    firmasiz kirim/chiqim ham unga kiradi va jadval doim to'g'ri yig'iladi;
 *  - umumiy xarajat `allocateSharedExpense` bilan bo'linadi, ya'ni ulushlar
 *    yig'indisi aynan umumiy summaga teng (yaxlitlash qoldig'i yo'qolmaydi).
 */
export function computeFirmReport(
  transactions: readonly Transaction[],
  context: StatsContext,
  range: DateRange,
): FirmReport {
  const idx = index(context);

  const inRange = transactions.filter(
    (tx) => !tx.deletedAt && tx.kind !== 'transfer' && tx.date >= range.start && tx.date <= range.end,
  );

  const columns = new Map<string, ReportColumn>();
  for (const firm of context.firms) {
    if (firm.active) columns.set(firm.id, emptyColumn(firm.id, firm.name));
  }
  const columnFor = (id: string): ReportColumn => {
    const existing = columns.get(id);
    if (existing) return existing;
    const created = emptyColumn(id, id === NO_FIRM ? 'Firmasiz' : (idx.firmById.get(id)?.name ?? '—'));
    columns.set(id, created);
    return created;
  };

  const total = emptyColumn('__total__', 'Jami');
  const incomeByFirm = new Map<string, MinorUnits>();
  const usedAccounts = new Set<string>();
  let sharedTotalMinor = 0;

  for (const tx of inRange) {
    const firmId = firmOf(tx, idx.pointById);

    if (tx.kind === 'income') {
      if (!countsAsRevenue(tx, idx.pointById)) continue;
      const column = columnFor(firmId ?? NO_FIRM);
      column.incomeMinor += tx.baseAmountMinor;
      column.incomeByAccount[tx.accountId] = (column.incomeByAccount[tx.accountId] ?? 0) + tx.baseAmountMinor;
      total.incomeMinor += tx.baseAmountMinor;
      total.incomeByAccount[tx.accountId] = (total.incomeByAccount[tx.accountId] ?? 0) + tx.baseAmountMinor;
      usedAccounts.add(tx.accountId);
      if (firmId) bump(incomeByFirm, firmId, tx.baseAmountMinor);
      continue;
    }

    total.directExpenseMinor += tx.baseAmountMinor;
    if (firmId === null) {
      sharedTotalMinor += tx.baseAmountMinor;
    } else {
      columnFor(firmId).directExpenseMinor += tx.baseAmountMinor;
    }
  }

  // Umumiy xarajat faol firmalarga bo'linadi. `direct` rejimida u umuman
  // bo'linmaydi va «Firmasiz» ustunida qoladi.
  const activeFirmIds = context.firms.filter((firm) => firm.active).map((firm) => firm.id);
  const shares = allocateSharedExpense(
    sharedTotalMinor,
    activeFirmIds,
    incomeByFirm,
    context.sharedExpenseAllocation,
  );

  let allocated = 0;
  for (const [firmId, amount] of shares) {
    columnFor(firmId).sharedExpenseMinor += amount;
    allocated += amount;
  }
  // Taqsimlanmagan qoldiq (masalan `direct` rejimi) ko'zdan yashirilmaydi.
  const unallocated = sharedTotalMinor - allocated;
  if (unallocated !== 0) columnFor(NO_FIRM).directExpenseMinor += unallocated;

  // «Jami» ustunidagi bevosita/umumiy ajratmasi.
  total.sharedExpenseMinor = allocated;
  total.directExpenseMinor -= allocated;

  const ordered = [
    ...context.firms.filter((firm) => firm.active && columns.has(firm.id)).map((firm) => columns.get(firm.id)!),
    ...(columns.has(NO_FIRM) ? [columns.get(NO_FIRM)!] : []),
  ];

  const accountIds = context.accounts.filter((account) => usedAccounts.has(account.id)).map((a) => a.id);

  return {
    columns: ordered.map(seal),
    total: seal(total),
    accountIds,
    sharedTotalMinor,
    allocation: context.sharedExpenseAllocation,
    sharedShares: Array.from(shares.entries()).map(([id, amount]) => ({
      id,
      name: idx.firmById.get(id)?.name ?? '—',
      percent: sharedTotalMinor > 0 ? (amount / sharedTotalMinor) * 100 : 0,
    })),
  };
}

/** O'sish foizi. Oldingi davr nolga teng bo'lsa `null` (bo'lish xatosi o'rniga). */
export function growthPercent(current: MinorUnits, previous: MinorUnits): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

// ---------------------------------------------------------------------------
// Dinamika — oylar bo'yicha
// ---------------------------------------------------------------------------

export interface TrendReportRow {
  id: string;
  name: string;
  /** Qiymatlar `periods` bilan bir xil tartibda. */
  incomeMinor: MinorUnits[];
  expenseMinor: MinorUnits[];
  profitMinor: MinorUnits[];
}

export interface TrendReport {
  /** `2026-01` yoki uzun davrda `2026` — eng eskisi birinchi. */
  periods: string[];
  /** Ustun sarlavhasi oy emas, yil ekanini bildiradi. */
  grouping: 'month' | 'year';
  rows: TrendReportRow[];
  total: Omit<TrendReportRow, 'id' | 'name'>;
}

/** Uzun davrda ustun soni jadvalni o'qib bo'lmas qilib qo'yadi. */
const MAX_COLUMNS = 24;

function slices(range: DateRange): { key: string; range: DateRange; grouping: 'month' | 'year' }[] {
  const months: { key: string; range: DateRange; grouping: 'month' | 'year' }[] = [];
  let cursor = startOfMonth(range.start);
  while (cursor <= range.end && months.length <= MAX_COLUMNS * 12) {
    months.push({
      key: cursor.slice(0, 7),
      range: { start: maxIso(cursor, range.start), end: minIso(endOfMonth(cursor), range.end) },
      grouping: 'month',
    });
    cursor = startOfMonth(addMonths(cursor, 1));
  }
  if (months.length <= MAX_COLUMNS) return months;

  // Ikki yildan uzun davr oylarga bo'linsa jadval o'qilmaydi — yilga o'tamiz.
  const years: { key: string; range: DateRange; grouping: 'month' | 'year' }[] = [];
  for (const month of months) {
    const year = month.key.slice(0, 4);
    const last = years[years.length - 1];
    if (last && last.key === year) last.range = { start: last.range.start, end: month.range.end };
    else years.push({ key: year, range: month.range, grouping: 'year' });
  }
  return years;
}

/**
 * Oylar (yoki yillar) bo'yicha firma kesimi.
 *
 * Har bir ustun `computeFirmReport` ning o'zi bilan hisoblanadi, ya'ni umumiy
 * xarajat har oyda o'sha oyning daromadiga qarab taqsimlanadi — yil bo'yicha
 * bir marta taqsimlab, keyin oylarga bo'lishdan farqli. Bu to'g'riroq: iyulda
 * ishlamagan firma iyul xarajatidan ulush olmaydi.
 */
export function computeTrendReport(
  transactions: readonly Transaction[],
  context: StatsContext,
  range: DateRange,
): TrendReport {
  const parts = slices(range);
  const reports = parts.map((part) => computeFirmReport(transactions, context, part.range));

  // Ustunlar oydan oyga farq qilishi mumkin («Firmasiz» faqat ba'zi oyda
  // paydo bo'ladi), shuning uchun avval barcha nomlar yig'iladi.
  const names = new Map<string, string>();
  for (const report of reports) {
    for (const column of report.columns) names.set(column.id, column.name);
  }

  const rows: TrendReportRow[] = [...names.entries()].map(([id, name]) => ({
    id,
    name,
    incomeMinor: reports.map((report) => report.columns.find((c) => c.id === id)?.incomeMinor ?? 0),
    expenseMinor: reports.map((report) => report.columns.find((c) => c.id === id)?.expenseMinor ?? 0),
    profitMinor: reports.map((report) => report.columns.find((c) => c.id === id)?.profitMinor ?? 0),
  }));

  return {
    periods: parts.map((part) => part.key),
    grouping: parts[0]?.grouping ?? 'month',
    rows,
    total: {
      incomeMinor: reports.map((report) => report.total.incomeMinor),
      expenseMinor: reports.map((report) => report.total.expenseMinor),
      profitMinor: reports.map((report) => report.total.profitMinor),
    },
  };
}

/** Nom bo'yicha oylar (yillar) kesimi — savdo nuqtalari yoki kategoriyalar uchun. */
export interface SliceTrend {
  periods: string[];
  grouping: 'month' | 'year';
  rows: { id: string; name: string; values: MinorUnits[]; totalMinor: MinorUnits }[];
}

/**
 * Savdo nuqtalari (kirim) va chiqim kategoriyalari bo'yicha oylar kesimi.
 * Har bir oy `computeDashboard` ning o'zi bilan hisoblanadi — dashboard va
 * hisobotdagi raqamlar bir xil manbadan chiqadi.
 */
export function computeSliceTrends(
  transactions: readonly Transaction[],
  context: StatsContext,
  query: StatsQuery,
): { points: SliceTrend; categories: SliceTrend } {
  const parts = slices(query.range);
  const perPart = parts.map((part) =>
    computeDashboard(transactions, context, { range: part.range, firmId: query.firmId }, part.range),
  );

  const build = (pick: (stats: DashboardStats) => readonly NamedTotal[]): SliceTrend => {
    const names = new Map<string, string>();
    for (const stats of perPart) for (const row of pick(stats)) names.set(row.id, row.name);
    const rows = [...names.entries()].map(([id, name]) => {
      const values = perPart.map((stats) => pick(stats).find((row) => row.id === id)?.totalMinor ?? 0);
      return { id, name, values, totalMinor: values.reduce((sum, value) => sum + value, 0) };
    });
    rows.sort((a, b) => b.totalMinor - a.totalMinor);
    return { periods: parts.map((part) => part.key), grouping: parts[0]?.grouping ?? 'month', rows };
  };

  return { points: build((stats) => stats.byPoint), categories: build((stats) => stats.byCategory) };
}
