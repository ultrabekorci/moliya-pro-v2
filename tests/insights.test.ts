import { describe, expect, it } from 'vitest';
import { buildInsights } from '../src/shared/insights';
import type { InsightOptions } from '../src/shared/insights';
import type { DashboardStats, NamedTotal } from '../src/shared/types';

const money = (minor: number): string => `${Math.round(minor / 100)} so'm`;

const options: InsightOptions = {
  today: '2026-08-29',
  range: { start: '2026-08-01', end: '2026-08-31' },
  money,
};

function named(entries: [string, number][]): NamedTotal[] {
  return entries.map(([name, totalMinor]) => ({ id: name, name, totalMinor }));
}

function stats(partial: Partial<DashboardStats> = {}): DashboardStats {
  const income = partial.current?.incomeMinor ?? 0;
  const expense = partial.current?.expenseMinor ?? 0;
  return {
    baseCurrency: 'UZS',
    current: { incomeMinor: income, expenseMinor: expense, profitMinor: income - expense },
    previous: { incomeMinor: 0, expenseMinor: 0, profitMinor: 0 },
    trend: [],
    byFirm: [],
    byPoint: [],
    byCategory: [],
    byAccount: [],
    previousByPoint: [],
    previousByCategory: [],
    firmCards: [],
    transactionCount: 0,
    ...partial,
  };
}

const ids = (list: { id: string }[]): string[] => list.map((item) => item.id);

describe('buildInsights', () => {
  it('ma’lumot bo‘lmasa hech narsa aytmaydi', () => {
    expect(buildInsights(stats(), options)).toEqual([]);
  });

  it('chiqim kirimdan tez o‘sganini aytadi', () => {
    const found = buildInsights(
      stats({
        current: { incomeMinor: 110, expenseMinor: 200, profitMinor: -90 },
        previous: { incomeMinor: 100, expenseMinor: 100, profitMinor: 0 },
      }),
      options,
    );
    expect(ids(found)).toContain('expense-outpaces-income');
    expect(found.find((item) => item.id === 'expense-outpaces-income')?.detail).toContain('+100%');
  });

  it('kichik o‘zgarishda jim turadi', () => {
    // Kirim +2%, chiqim +4% — bu shovqin, e'lon qilinmasligi kerak.
    const found = buildInsights(
      stats({
        current: { incomeMinor: 102, expenseMinor: 52, profitMinor: 50 },
        previous: { incomeMinor: 100, expenseMinor: 50, profitMinor: 50 },
      }),
      options,
    );
    expect(ids(found)).not.toContain('expense-outpaces-income');
  });

  it('marja o‘zgarishini punktda beradi', () => {
    const found = buildInsights(
      stats({
        current: { incomeMinor: 1000, expenseMinor: 800, profitMinor: 200 },
        previous: { incomeMinor: 1000, expenseMinor: 600, profitMinor: 400 },
      }),
      options,
    );
    const margin = found.find((item) => item.id === 'margin-shift');
    expect(margin?.tone).toBe('warning');
    expect(margin?.detail).toContain('40,0% → 20,0%');
  });

  it('eng katta o‘sish va pasayishni topadi', () => {
    const found = buildInsights(
      stats({
        current: { incomeMinor: 1000, expenseMinor: 0, profitMinor: 1000 },
        byPoint: named([
          ['Podval', 600],
          ['Koreyskiy', 400],
        ]),
        previousByPoint: named([
          ['Podval', 200],
          ['Koreyskiy', 800],
        ]),
      }),
      options,
    );
    expect(found.find((item) => item.id.startsWith('point-up'))?.title).toContain('Podval');
    expect(found.find((item) => item.id.startsWith('point-down'))?.title).toContain('Koreyskiy');
  });

  it('yo‘qolib qolgan nuqtani ham ko‘radi', () => {
    // Joriy ro'yxatda umuman yo'q — oldingi davrda bor edi.
    const found = buildInsights(
      stats({
        current: { incomeMinor: 1000, expenseMinor: 0, profitMinor: 1000 },
        byPoint: named([['Podval', 1000]]),
        previousByPoint: named([
          ['Podval', 1000],
          ['Nashriyot', 500],
        ]),
      }),
      options,
    );
    const down = found.find((item) => item.id.startsWith('point-down'));
    expect(down?.title).toContain('Nashriyot');
    expect(down?.detail).toContain('yozuv yo‘q');
  });

  it('daromad bitta nuqtaga bog‘lanib qolganini aytadi', () => {
    const found = buildInsights(
      stats({
        current: { incomeMinor: 1000, expenseMinor: 0, profitMinor: 1000 },
        byPoint: named([
          ['Podval', 700],
          ['Koreyskiy', 300],
        ]),
      }),
      options,
    );
    expect(found.find((item) => item.id === 'concentration')?.title).toContain('70%');
  });

  it('bitta nuqta bo‘lsa bog‘liqlik haqida gapirmaydi', () => {
    // Yagona nuqta 100% beradi — bu xabar emas, shunchaki fakt.
    const found = buildInsights(
      stats({
        current: { incomeMinor: 1000, expenseMinor: 0, profitMinor: 1000 },
        byPoint: named([['Podval', 1000]]),
      }),
      options,
    );
    expect(ids(found)).not.toContain('concentration');
  });

  it('davom etayotgan davr uchun prognoz beradi', () => {
    const found = buildInsights(
      stats({ current: { incomeMinor: 2900, expenseMinor: 0, profitMinor: 2900 } }),
      options,
    );
    // 29 kunda 2900 → 31 kunga 3100.
    expect(found.find((item) => item.id === 'forecast')?.detail).toContain('≈ 31');
  });

  it('tugagan davr uchun prognoz bermaydi', () => {
    const found = buildInsights(
      stats({ current: { incomeMinor: 2900, expenseMinor: 0, profitMinor: 2900 } }),
      { ...options, today: '2026-09-15' },
    );
    expect(ids(found)).not.toContain('forecast');
  });
});
