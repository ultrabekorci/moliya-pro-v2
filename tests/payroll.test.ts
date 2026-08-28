import { describe, expect, it } from 'vitest';
import {
  computeLine,
  computeTotals,
  deductionOf,
  earnedForPeriod,
  formatMonth,
  isIsoMonth,
  monthOf,
  periodColumns,
  shiftMonth,
} from '../src/shared/payroll';
import type { PayrollLine } from '../src/shared/types';

let counter = 0;
function line(partial: Partial<PayrollLine> = {}): PayrollLine {
  counter += 1;
  return {
    id: `l${counter}`,
    employeeId: `e${counter}`,
    employeeName: `Xodim ${counter}`,
    employeeKind: 'fixed',
    note: '',
    sortOrder: counter,
    earnings: [],
    deductions: [],
    payments: [],
    ...partial,
  };
}

const earning = (period: string, amountMinor: number, kind: 'salary' | 'bonus' = 'salary') => ({
  id: `${period}-${amountMinor}`,
  period,
  kind,
  amountMinor,
  note: '',
});

const deduction = (deductionTypeId: string, amountMinor: number) => ({
  id: `${deductionTypeId}-${amountMinor}`,
  deductionTypeId,
  amountMinor,
});

const payment = (amountMinor: number) => ({
  id: `p${amountMinor}`,
  date: '2026-08-05',
  amountMinor,
  accountId: null,
  batchId: null,
  note: '',
});

describe('oy bilan ishlash', () => {
  it('to‘g‘ri yozilgan oyni tanidi', () => {
    expect(isIsoMonth('2026-08')).toBe(true);
    expect(isIsoMonth('2026-13')).toBe(false);
    expect(isIsoMonth('2026-00')).toBe(false);
    expect(isIsoMonth('2026-8')).toBe(false);
    expect(isIsoMonth('')).toBe(false);
  });

  it('sanadan oyni ajratadi', () => {
    expect(monthOf('2026-08-23')).toBe('2026-08');
  });

  it('oyni suradi va yil chegarasidan o‘tadi', () => {
    expect(shiftMonth('2026-08', -1)).toBe('2026-07');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2025-12', 1)).toBe('2026-01');
    expect(shiftMonth('2026-06', -13)).toBe('2025-05');
  });

  it('oyni o‘zbekcha yozadi', () => {
    expect(formatMonth('2026-08')).toBe('avgust 2026');
    expect(formatMonth('2026-01')).toBe('yanvar 2026');
  });
});

describe('computeLine — Excel ustunlarining muqobili', () => {
  it('hisoblangan, ushlab qolingan, olish kerak va qolgan', () => {
    // Excel'dagi Iyun / Qobilov Ilyosbek satri.
    const row = line({
      earnings: [earning('2026-05', 1_017_000), earning('2026-06', 8_344_000)],
      deductions: [deduction('plastik', 1_300_000)],
      payments: [payment(8_062_000)],
    });

    const totals = computeLine(row);
    expect(totals.earnedMinor).toBe(9_361_000); // JAMI OYLIK
    expect(totals.deductedMinor).toBe(1_300_000); // UMUMIY QARZ
    expect(totals.payableMinor).toBe(8_061_000); // OLISH KERAK OYLIK
    expect(totals.paidMinor).toBe(8_062_000);
    expect(totals.remainingMinor).toBe(-1_000); // QOLGAN
  });

  it('bir nechta ushlab qolish qo‘shiladi', () => {
    const row = line({
      earnings: [earning('2026-06', 19_614_000)],
      deductions: [
        deduction('qarzdorlik', 404_000),
        deduction('avans', 7_600_000),
        deduction('plastik', 1_300_000),
        deduction('boshqa', 1_516_000),
      ],
    });
    const totals = computeLine(row);
    expect(totals.deductedMinor).toBe(10_820_000);
    expect(totals.payableMinor).toBe(8_794_000);
  });

  it('bonus ham hisoblangan summaga kiradi', () => {
    const row = line({
      earnings: [earning('2026-08', 3_000_000), earning('2026-08', 500_000, 'bonus')],
    });
    expect(computeLine(row).earnedMinor).toBe(3_500_000);
  });

  it('bo‘sh satrda hammasi nol', () => {
    expect(computeLine(line())).toEqual({
      earnedMinor: 0,
      deductedMinor: 0,
      payableMinor: 0,
      paidMinor: 0,
      remainingMinor: 0,
    });
  });

  it('ushlab qolish hisoblangandan ko‘p bo‘lsa manfiy chiqadi', () => {
    const row = line({
      earnings: [earning('2026-06', 1_560_000)],
      deductions: [deduction('avans', 1_615_000)],
    });
    expect(computeLine(row).payableMinor).toBe(-55_000);
  });
});

describe('computeTotals — «Jami» satri', () => {
  it('satrlar yig‘indisiga aynan teng', () => {
    const rows = [
      line({ earnings: [earning('2026-06', 1_000)], deductions: [deduction('avans', 200)], payments: [payment(500)] }),
      line({ earnings: [earning('2026-06', 2_500)], deductions: [deduction('avans', 700)] }),
      line({ earnings: [earning('2026-05', 300), earning('2026-06', 700)] }),
    ];
    const totals = computeTotals(rows);

    expect(totals.earnedMinor).toBe(4_500);
    expect(totals.deductedMinor).toBe(900);
    expect(totals.payableMinor).toBe(3_600);
    expect(totals.paidMinor).toBe(500);
    expect(totals.remainingMinor).toBe(3_100);

    // Har bir ustun satrlarning o'z yig'indisiga teng bo'lishi shart.
    const bySum = rows.map(computeLine);
    expect(totals.earnedMinor).toBe(bySum.reduce((a, b) => a + b.earnedMinor, 0));
    expect(totals.remainingMinor).toBe(bySum.reduce((a, b) => a + b.remainingMinor, 0));
  });
});

describe('kesimlar', () => {
  it('tur bo‘yicha ushlab qolishni ajratadi', () => {
    const row = line({ deductions: [deduction('avans', 100), deduction('plastik', 250)] });
    expect(deductionOf(row, 'avans')).toBe(100);
    expect(deductionOf(row, 'plastik')).toBe(250);
    expect(deductionOf(row, 'yo‘q')).toBe(0);
  });

  it('oy bo‘yicha hisoblangan summani ajratadi', () => {
    const row = line({
      earnings: [earning('2026-05', 400), earning('2026-06', 900), earning('2026-06', 100, 'bonus')],
    });
    expect(earnedForPeriod(row, '2026-05')).toBe(400);
    expect(earnedForPeriod(row, '2026-06')).toBe(1_000);
    expect(earnedForPeriod(row, '2026-04')).toBe(0);
  });
});

describe('periodColumns', () => {
  it('oylikning o‘z oyi har doim bo‘ladi', () => {
    expect(periodColumns({ period: '2026-08', lines: [] })).toEqual(['2026-08']);
  });

  it('eski oylar ham ustun bo‘lib qo‘shiladi va tartiblanadi', () => {
    const columns = periodColumns({
      period: '2026-08',
      lines: [
        line({ earnings: [earning('2026-07', 10)] }),
        line({ earnings: [earning('2026-05', 20), earning('2026-08', 30)] }),
      ],
    });
    expect(columns).toEqual(['2026-05', '2026-07', '2026-08']);
  });
});
