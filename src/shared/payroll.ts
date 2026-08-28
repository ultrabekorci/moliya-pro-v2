/**
 * Oylik hisob-kitobi — sof funksiyalar. Server ham, klient ham shu bitta
 * implementatsiyadan foydalanadi, shuning uchun ekrandagi raqam bilan bazaga
 * yozilgani hech qachon farq qilmaydi.
 *
 * Excel'dagi ustunlarning aynan muqobili:
 *   JAMI OYLIK        → `earnedMinor`     (barcha hisoblangan summalar)
 *   UMUMIY QARZ       → `deductedMinor`   (barcha ushlab qolishlar)
 *   OLISH KERAK OYLIK → `payableMinor`    (hisoblangan − ushlab qolingan)
 *   QOLGAN            → `remainingMinor`  (olish kerak − to'langan)
 */

import type {
  IsoMonth,
  MinorUnits,
  Payroll,
  PayrollLine,
  PayrollLineTotals,
  PayrollSummary,
} from './types';

/** `YYYY-MM` to'g'ri yozilganmi. */
export function isIsoMonth(value: unknown): value is IsoMonth {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Sanadan oyni ajratadi: `2026-08-23` → `2026-08`. */
export function monthOf(date: string): IsoMonth {
  return date.slice(0, 7);
}

/** Oyni surish: `('2026-01', -1)` → `2025-12`. */
export function shiftMonth(period: IsoMonth, months: number): IsoMonth {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const total = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(total / 12);
  const nextMonth = total - nextYear * 12 + 1;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
}

const MONTH_NAMES = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
];

/** `2026-08` → `avgust 2026`. */
export function formatMonth(period: IsoMonth): string {
  if (!isIsoMonth(period)) return period;
  const month = Number(period.slice(5, 7));
  return `${MONTH_NAMES[month - 1] ?? period} ${period.slice(0, 4)}`;
}

function sum(values: readonly { amountMinor: MinorUnits }[]): MinorUnits {
  let total = 0;
  for (const value of values) total += value.amountMinor;
  return total;
}

/** Bitta satrning to'liq hisob-kitobi. */
export function computeLine(line: PayrollLine): PayrollLineTotals {
  const earnedMinor = sum(line.earnings);
  const deductedMinor = sum(line.deductions);
  const paidMinor = sum(line.payments);
  const payableMinor = earnedMinor - deductedMinor;
  return {
    earnedMinor,
    deductedMinor,
    payableMinor,
    paidMinor,
    remainingMinor: payableMinor - paidMinor,
  };
}

/** Butun jadvalning yig'indisi — pastdagi «Jami» satri. */
export function computeTotals(lines: readonly PayrollLine[]): PayrollLineTotals {
  const totals: PayrollLineTotals = {
    earnedMinor: 0,
    deductedMinor: 0,
    payableMinor: 0,
    paidMinor: 0,
    remainingMinor: 0,
  };
  for (const line of lines) {
    const one = computeLine(line);
    totals.earnedMinor += one.earnedMinor;
    totals.deductedMinor += one.deductedMinor;
    totals.payableMinor += one.payableMinor;
    totals.paidMinor += one.paidMinor;
    totals.remainingMinor += one.remainingMinor;
  }
  return totals;
}

/** Bitta ushlab qolish turi bo'yicha satrdagi summa. */
export function deductionOf(line: PayrollLine, deductionTypeId: string): MinorUnits {
  return line.deductions
    .filter((item) => item.deductionTypeId === deductionTypeId)
    .reduce((total, item) => total + item.amountMinor, 0);
}

/** Bitta oy uchun hisoblangan summa (barcha turlari bilan). */
export function earnedForPeriod(line: PayrollLine, period: IsoMonth): MinorUnits {
  return line.earnings
    .filter((item) => item.period === period)
    .reduce((total, item) => total + item.amountMinor, 0);
}

/**
 * Jadvalda ustun bo'lib chiqadigan oylar.
 *
 * Oylikning o'z oyi HAR DOIM bor, qolganlari satrlarda uchragani bo'yicha
 * qo'shiladi — shunda «uchinchi oy uchun to'lov keldi» degan holat ham
 * jadvalga o'zi sig'adi.
 */
export function periodColumns(payroll: Pick<Payroll, 'period' | 'lines'>): IsoMonth[] {
  const found = new Set<IsoMonth>([payroll.period]);
  for (const line of payroll.lines) {
    for (const earning of line.earnings) found.add(earning.period);
  }
  return Array.from(found).sort();
}

/** Ro'yxat uchun qisqa xulosa. */
export function summarize(payroll: Payroll): PayrollSummary {
  const totals = computeTotals(payroll.lines);
  return {
    id: payroll.id,
    period: payroll.period,
    status: payroll.status,
    currency: payroll.currency,
    employeeCount: payroll.lines.length,
    ...totals,
  };
}
