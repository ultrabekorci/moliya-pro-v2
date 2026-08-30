import { describe, expect, it } from 'vitest';
import { debtTotals, runningBalance, summarizeDebts } from '../src/shared/debt';
import type { Debt, DebtPayment, DebtView } from '../src/shared/types';

let counter = 0;
function payment(partial: Partial<DebtPayment> = {}): DebtPayment {
  counter += 1;
  return {
    id: `p${counter}`,
    debtId: 'c1',
    date: '2026-01-31',
    principalMinor: 0,
    interestMinor: 0,
    penaltyMinor: 0,
    batchId: null,
    note: '',
    ...partial,
  };
}

const base: Debt = {
  id: 'c1',
  direction: 'payable',
  counterparty: 'Bank A',
  name: 'Kredit 1',
  contractNumber: '06-1236051',
  firmId: null,
  currency: 'UZS',
  principalMinor: 10_000_000_00,
  termMonths: 24,
  startDate: '2025-01-15',
  dueDate: null,
  monthlyPlanMinor: 0,
  status: 'active',
  note: '',
  sortOrder: 10,
};

function view(partial: Partial<Debt>, payments: DebtPayment[], today = '2026-01-15'): DebtView {
  const debt = { ...base, ...partial };
  return { ...debt, payments, totals: debtTotals(debt, payments, today) };
}

describe('debtTotals', () => {
  it('uch qismni alohida yig‘adi', () => {
    const totals = debtTotals(
      base,
      [
        payment({ principalMinor: 1_000_000_00, interestMinor: 200_000_00, penaltyMinor: 5_000_00 }),
        payment({ principalMinor: 1_000_000_00, interestMinor: 180_000_00 }),
      ],
      '2026-01-15',
    );
    expect(totals.paidPrincipalMinor).toBe(2_000_000_00);
    expect(totals.paidInterestMinor).toBe(380_000_00);
    expect(totals.paidPenaltyMinor).toBe(5_000_00);
    expect(totals.paidTotalMinor).toBe(2_385_000_00);
  });

  it('qolgan qarzni saqlamaydi — hisoblaydi', () => {
    const totals = debtTotals(base, [payment({ principalMinor: 4_000_000_00 })], '2026-01-15');
    expect(totals.remainingPrincipalMinor).toBe(6_000_000_00);
    expect(totals.progressPercent).toBe(40);
  });

  it('ortiqcha to‘lovda qarz manfiy bo‘lmaydi', () => {
    const totals = debtTotals(base, [payment({ principalMinor: 12_000_000_00 })], '2026-01-15');
    expect(totals.remainingPrincipalMinor).toBe(0);
    expect(totals.progressPercent).toBe(100);
  });

  it('qolgan kunni muddat oxiridan hisoblaydi', () => {
    // 2025-01-15 + 24 oy = 2027-01-15; bugun 2027-01-10 → 5 kun.
    expect(debtTotals(base, [], '2027-01-10').daysLeft).toBe(5);
    // Muddat o'tib ketgan bo'lsa manfiy — «necha kun kechikdi» degani.
    expect(debtTotals(base, [], '2027-01-20').daysLeft).toBe(-5);
  });

  it('aniq qaytarish sanasi muddatdan ustun turadi', () => {
    // Sana berilgan bo'lsa oyni hisoblab o'tirmaymiz.
    expect(debtTotals({ ...base, dueDate: '2026-06-30' }, [], '2026-06-20').daysLeft).toBe(10);
  });

  it('muddat belgilanmagan bo‘lsa qolgan kun — null', () => {
    expect(debtTotals({ ...base, termMonths: 0 }, [], '2026-01-15').daysLeft).toBeNull();
  });

  it('muddati o‘tgan va qoldiq bor bo‘lsa «overdue»', () => {
    expect(debtTotals(base, [], '2027-06-01').overdue).toBe(true);
    // To'liq to'langan qarz kech emas.
    expect(debtTotals(base, [payment({ principalMinor: 10_000_000_00 })], '2027-06-01').overdue).toBe(false);
  });

  it('bo‘sh reja qatorini «oxirgi to‘lov» deb hisoblamaydi', () => {
    // Kelajak oylar jadvalda nol bilan turadi — ular to'lov emas.
    const totals = debtTotals(
      base,
      [
        payment({ date: '2026-01-31', principalMinor: 1_000_000_00 }),
        payment({ date: '2026-02-28' }),
        payment({ date: '2026-03-31' }),
      ],
      '2026-02-10',
    );
    expect(totals.lastPaymentDate).toBe('2026-01-31');
  });
});

describe('summarizeDebts', () => {
  it('qarshi tomon bo‘yicha guruhlaydi', () => {
    const groups = summarizeDebts([
      view({ id: 'a', counterparty: 'Bank A' }, [payment({ principalMinor: 3_000_000_00 })]),
      view({ id: 'b', counterparty: 'Bank A' }, []),
      view({ id: 'c', counterparty: 'Bank B' }, []),
    ]);
    expect(groups.byCounterparty.map((group) => `${group.key}:${group.count}`)).toEqual(['Bank A:2', 'Bank B:1']);
  });

  it('valyutasi har xil kreditni bitta songa qo‘shmaydi', () => {
    const groups = summarizeDebts([
      view({ id: 'a', counterparty: 'Bank A', currency: 'UZS' }, []),
      view({ id: 'b', counterparty: 'Bank A', currency: 'USD', principalMinor: 5_000_00 }, []),
    ]);
    expect(groups.byCounterparty).toHaveLength(2);
    expect(groups.positions.map((p) => p.currency).sort()).toEqual(['USD', 'UZS']);
  });

  it('qarshi tomon yozilmagan bo‘lsa ham yiqilmaydi', () => {
    const groups = summarizeDebts([view({ counterparty: '  ' }, [])]);
    expect(groups.byCounterparty[0]?.key).toBe('—');
  });
});

describe('runningBalance', () => {
  it('har to‘lovdan keyingi qoldiqni beradi', () => {
    const rows = [
      payment({ id: 'x', date: '2026-02-28', principalMinor: 2_000_000_00 }),
      payment({ id: 'y', date: '2026-01-31', principalMinor: 3_000_000_00 }),
    ];
    // Kiritish tartibi emas, SANA muhim.
    const left = runningBalance(10_000_000_00, rows);
    expect(left.get('y')).toBe(7_000_000_00);
    expect(left.get('x')).toBe(5_000_000_00);
  });
});
