import { describe, expect, it } from 'vitest';
import { creditTotals, runningBalance, summarizeCredits } from '../src/shared/credit';
import type { Credit, CreditPayment, CreditView } from '../src/shared/types';

let counter = 0;
function payment(partial: Partial<CreditPayment> = {}): CreditPayment {
  counter += 1;
  return {
    id: `p${counter}`,
    creditId: 'c1',
    date: '2026-01-31',
    principalMinor: 0,
    interestMinor: 0,
    penaltyMinor: 0,
    batchId: null,
    note: '',
    ...partial,
  };
}

const base: Credit = {
  id: 'c1',
  name: 'Kredit 1',
  contractNumber: '06-1236051',
  lender: 'Bank A',
  firmId: null,
  currency: 'UZS',
  principalMinor: 10_000_000_00,
  termMonths: 24,
  startDate: '2025-01-15',
  status: 'active',
  note: '',
  sortOrder: 10,
};

function view(partial: Partial<Credit>, payments: CreditPayment[], today = '2026-01-15'): CreditView {
  const credit = { ...base, ...partial };
  return { ...credit, payments, totals: creditTotals(credit, payments, today) };
}

describe('creditTotals', () => {
  it('uch qismni alohida yig‘adi', () => {
    const totals = creditTotals(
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
    const totals = creditTotals(base, [payment({ principalMinor: 4_000_000_00 })], '2026-01-15');
    expect(totals.remainingPrincipalMinor).toBe(6_000_000_00);
    expect(totals.progressPercent).toBe(40);
  });

  it('ortiqcha to‘lovda qarz manfiy bo‘lmaydi', () => {
    const totals = creditTotals(base, [payment({ principalMinor: 12_000_000_00 })], '2026-01-15');
    expect(totals.remainingPrincipalMinor).toBe(0);
    expect(totals.progressPercent).toBe(100);
  });

  it('qolgan oyni muddat oxiridan hisoblaydi', () => {
    // 2025-01-15 + 24 oy = 2027-01-15; bugun 2026-01-15 → 12 oy.
    expect(creditTotals(base, [], '2026-01-15').monthsLeft).toBe(12);
    // Muddat o'tib ketgan bo'lsa manfiy emas, nol.
    expect(creditTotals(base, [], '2028-01-15').monthsLeft).toBe(0);
  });

  it('muddat belgilanmagan bo‘lsa qolgan oy — null', () => {
    expect(creditTotals({ ...base, termMonths: 0 }, [], '2026-01-15').monthsLeft).toBeNull();
  });

  it('bo‘sh reja qatorini «oxirgi to‘lov» deb hisoblamaydi', () => {
    // Kelajak oylar jadvalda nol bilan turadi — ular to'lov emas.
    const totals = creditTotals(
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

describe('summarizeCredits', () => {
  it('qarz beruvchi bo‘yicha guruhlaydi', () => {
    const groups = summarizeCredits([
      view({ id: 'a', lender: 'Bank A' }, [payment({ principalMinor: 3_000_000_00 })]),
      view({ id: 'b', lender: 'Bank A' }, []),
      view({ id: 'c', lender: 'Bank B' }, []),
    ]);
    expect(groups.byLender.map((g) => `${g.key}:${g.count}`)).toEqual(['Bank A:2', 'Bank B:1']);
  });

  it('valyutasi har xil kreditni bitta songa qo‘shmaydi', () => {
    const groups = summarizeCredits([
      view({ id: 'a', lender: 'Bank A', currency: 'UZS' }, []),
      view({ id: 'b', lender: 'Bank A', currency: 'USD', principalMinor: 5_000_00 }, []),
    ]);
    expect(groups.byLender).toHaveLength(2);
    expect(groups.byCurrency.map((g) => g.key).sort()).toEqual(['USD', 'UZS']);
  });

  it('qarz beruvchi yozilmagan bo‘lsa ham yiqilmaydi', () => {
    const groups = summarizeCredits([view({ lender: '  ' }, [])]);
    expect(groups.byLender[0]?.key).toBe('—');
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
