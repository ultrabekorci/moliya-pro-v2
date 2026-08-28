import { describe, expect, it } from 'vitest';
import { collectStaff, monthNumber, planSheet } from '../src/server/import/payroll';
import type { Cell, Sheet } from '../src/server/import/source';

const cell = (value: string | number | null, formula?: string | null, hasFormula?: boolean): Cell => ({
  value,
  hasFormula: hasFormula ?? formula !== undefined,
  formula: formula ?? null,
});

/** Excel'dagi varaqning kichraytirilgan nusxasi. */
function sheet(name: string, header: string[], rows: (Cell | undefined)[][]): Sheet {
  return { name, rows: [header.map((label) => cell(label)), ...rows] };
}

const HEADER = [
  '№',
  'F.I.SH',
  'GREENPEN QARZDORLIK',
  'AVANS',
  'PLASTIK',
  'BOSHQA',
  'UMUMIY QARZ',
  'MAY',
  'IYUN',
  'JAMI OYLIK',
  'OLISH KERAK OYLIK',
  'QOLGAN',
];

describe('monthNumber', () => {
  it('har xil yozilishni tanidi', () => {
    expect(monthNumber('Yanvar')).toBe(1);
    expect(monthNumber('AVGUST')).toBe(8);
    expect(monthNumber('iyul')).toBe(7);
    expect(monthNumber('dekabr')).toBe(12);
    expect(monthNumber('avgust 2026')).toBe(8);
  });

  it('oy bo‘lmagan matnda null', () => {
    expect(monthNumber('JAMI OYLIK')).toBeNull();
    expect(monthNumber('')).toBeNull();
  });
});

describe('planSheet', () => {
  it('foizli xodimning ikki oyini ajratadi va to‘lovni formuladan oladi', () => {
    const row = [
      cell(1),
      cell('Qobilov Ilyosbek'),
      undefined,
      undefined,
      cell(1_300_000),
      undefined,
      cell(1_300_000, 'sum(C3:F3)'),
      cell(1_017_000),
      cell(8_344_000),
      cell(9_361_000, 'H3+I3'),
      cell(8_061_000, 'J3-G3'),
      cell(-1_000, 'K3-8062000'),
    ];
    const plan = planSheet(sheet('Iyun', HEADER, [row]), 2026, 'UZS')!;

    expect(plan.period).toBe('2026-06');
    expect(plan.deductionNames).toEqual(['GREENPEN QARZDORLIK', 'AVANS', 'PLASTIK', 'BOSHQA']);
    expect(plan.mismatches).toEqual([]);

    const entry = plan.rows[0]!;
    expect(entry.percent).toBe(true);
    expect(entry.earnings).toEqual([
      { period: '2026-05', amountMinor: 101_700_000 },
      { period: '2026-06', amountMinor: 834_400_000 },
    ]);
    expect(entry.deductions).toEqual([{ name: 'PLASTIK', amountMinor: 130_000_000 }]);
    expect(entry.paidMinor).toBe(806_200_000);
  });

  it('qo‘lda yozilgan «jami oylik» — fiksli xodim, summa varaq oyiga yoziladi', () => {
    const row = [
      cell(28),
      cell('Rano opa'),
      undefined,
      undefined,
      undefined,
      undefined,
      cell(0, 'sum(C30:F30)'),
      undefined,
      undefined,
      cell(3_000_000),
      cell(3_000_000, 'J30-G30'),
      undefined,
    ];
    const plan = planSheet(sheet('Iyun', HEADER, [row]), 2026, 'UZS')!;
    const entry = plan.rows[0]!;

    expect(entry.percent).toBe(false);
    expect(entry.earnings).toEqual([{ period: '2026-06', amountMinor: 300_000_000 }]);
    expect(entry.paidMinor).toBe(0);
  });

  it('varaq oyidan keyingi oy ustuni — o‘tgan yilniki', () => {
    const header = [...HEADER];
    header[7] = 'DEKABR';
    header[8] = 'YANVAR';
    const row = [
      cell(1),
      cell('Xodim'),
      undefined,
      undefined,
      undefined,
      undefined,
      cell(0, 'sum'),
      cell(100_000),
      cell(200_000),
      cell(300_000, 'H+I'),
      cell(300_000, 'J-G'),
      undefined,
    ];
    const plan = planSheet(sheet('Yanvar', header, [row]), 2026, 'UZS')!;

    expect(plan.period).toBe('2026-01');
    expect(plan.rows[0]!.earnings.map((item) => item.period)).toEqual(['2025-12', '2026-01']);
  });

  it('«UMUMIY QARZDOR» deb yozilgan ustunni ham topadi', () => {
    const header = [...HEADER];
    header[6] = 'UMUMIY QARZDOR';
    const row = [
      cell(1),
      cell('Xodim'),
      undefined,
      cell(50_000),
      undefined,
      undefined,
      cell(50_000, 'sum'),
      undefined,
      cell(500_000),
      cell(500_000, 'H+I'),
      cell(450_000, 'J-G'),
      undefined,
    ];
    const plan = planSheet(sheet('Fevral', header, [row]), 2026, 'UZS')!;

    expect(plan.deductionNames).toHaveLength(4);
    expect(plan.rows[0]!.deductions).toEqual([{ name: 'AVANS', amountMinor: 5_000_000 }]);
    expect(plan.mismatches).toEqual([]);
  });

  it('varaqdagi «olish kerak» hisobga mos kelmasa ogohlantiradi', () => {
    const row = [
      cell(1),
      cell('Xodim'),
      undefined,
      undefined,
      cell(650_000),
      undefined,
      undefined, // UMUMIY QARZ bo'sh qolgan — varaq ushlab qolishni ayirmagan
      undefined,
      cell(4_000_000),
      cell(4_000_000, 'H+I'),
      cell(4_000_000),
      undefined,
    ];
    const plan = planSheet(sheet('Iyun', HEADER, [row]), 2026, 'UZS')!;

    expect(plan.mismatches).toHaveLength(1);
    expect(plan.mismatches[0]).toContain('olish kerak');
    // Ogohlantirish berilsa ham satr baribir ko'chiriladi.
    expect(plan.rows).toHaveLength(1);
  });

  it('«Jami» satri va bo‘sh qatorlar tashlab ketiladi', () => {
    const empty = [cell(2), undefined];
    const total = [undefined, cell('Jami'), undefined, undefined, undefined, undefined, cell(1_000)];
    const plan = planSheet(sheet('Iyun', HEADER, [empty, total]), 2026, 'UZS')!;
    expect(plan.rows).toHaveLength(0);
  });
});

describe('collectStaff', () => {
  it('bironta varaqda qo‘lda yozilgan bo‘lsa — fiksli, stavka eng so‘nggisidan', () => {
    const fixed = (total: number) => [
      cell(1),
      cell('Rano opa'),
      undefined,
      undefined,
      undefined,
      undefined,
      cell(0, 'sum'),
      undefined,
      undefined,
      cell(total),
      cell(total, 'J-G'),
      undefined,
    ];
    // Oxirgi varaqda formula turadi (oy hali to'ldirilmagan) — bu uni
    // foizliga aylantirib yubormasligi kerak.
    const blank = [
      cell(1),
      cell('Rano opa'),
      undefined,
      undefined,
      undefined,
      undefined,
      cell(0, 'sum'),
      undefined,
      undefined,
      cell(0, 'H+I'),
      cell(0, 'J-G'),
      undefined,
    ];

    const plans = [
      planSheet(sheet('May', HEADER, [fixed(2_800_000)]), 2026, 'UZS')!,
      planSheet(sheet('Iyun', HEADER, [fixed(3_000_000)]), 2026, 'UZS')!,
      planSheet(sheet('IYUL', HEADER, [blank]), 2026, 'UZS')!,
    ];

    const staff = collectStaff(plans);
    expect(staff).toHaveLength(1);
    expect(staff[0]!.percent).toBe(false);
    expect(staff[0]!.baseSalaryMinor).toBe(300_000_000);
  });
});
