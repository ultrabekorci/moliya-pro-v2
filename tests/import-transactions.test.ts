import { describe, expect, it } from 'vitest';
import {
  hasOriginalMarker,
  originalAmount,
  planTransactions,
  usageFromRows,
} from '../src/server/import/transactions';
import type { Cell, Sheet } from '../src/server/import/source';

const cell = (value: string | number | null): Cell => ({ value, hasFormula: false, formula: null });

const HEADER = ['Sana', 'Firma', 'Savdo nuqtasi', 'Kategoriya', "To'lov turi", 'Kirim', 'Chiqim', 'Izoh', 'ID'];

function sheet(rows: (string | number | null)[][]): Sheet {
  return { name: 'Kirim Chiqim', rows: [HEADER.map(cell), ...rows.map((row) => row.map(cell))] };
}

describe('planTransactions', () => {
  it('kirim va chiqimni ajratadi', () => {
    const plan = planTransactions([
      sheet([
        ['2026-08-01', '', 'Chorsu', 'Savdo tushumi', 'Naqd', 1_500_000, 0, 'tushum', '1001'],
        ['2026-08-02', '', '', 'Ijara', 'Bank', 0, 8_000_000, '', '1002'],
      ]),
    ]);

    expect(plan.skipped).toEqual([]);
    expect(plan.rows.map((row) => row.kind)).toEqual(['income', 'expense']);
    expect(plan.rows[0]?.inAmount).toBe(1_500_000);
    expect(plan.rows[1]?.outAmount).toBe(8_000_000);
    expect(plan.range).toEqual({ start: '2026-08-01', end: '2026-08-02' });
  });

  it('bir xil ID li satrlar bitta guruhga tushadi', () => {
    const plan = planTransactions([
      sheet([
        ['2026-08-01', '', 'Chorsu', 'Savdo tushumi', 'Naqd', 500, 0, '', '77'],
        ['2026-08-01', '', 'Chorsu', 'Savdo tushumi', 'Uzcard', 300, 0, '', '77'],
        ['2026-08-01', '', 'Chorsu', 'Savdo tushumi', 'Humo', 200, 0, '', '78'],
      ]),
    ]);

    expect(new Set(plan.rows.map((row) => row.batchKey)).size).toBe(2);
    expect(plan.rows[0]?.batchKey).toBe(plan.rows[1]?.batchKey);
  });

  it('bir xil ID bo‘lsa ham turli kun, tur va nuqta bitta guruhga tushmaydi', () => {
    const plan = planTransactions([
      sheet([
        ['2026-08-01', '', 'Chorsu', 'Savdo tushumi', 'Naqd', 500, 0, '', '77'],
        ['2026-08-01', '', '', 'Ijara', 'Naqd', 0, 100, '', '77'],
        ['2026-08-02', '', 'Chorsu', 'Savdo tushumi', 'Naqd', 400, 0, '', '77'],
        ['2026-08-01', '', 'Bozor', 'Savdo tushumi', 'Naqd', 300, 0, '', '77'],
      ]),
    ]);
    expect(new Set(plan.rows.map((row) => row.batchKey)).size).toBe(4);
  });

  it('Excel buzgan ID (1,78936E+12) ga qarab guruhlamaydi va ogohlantiradi', () => {
    const plan = planTransactions([
      sheet([
        ['2026-09-12', '', 'KOMPYUTER', 'Savdo tushumi', 'P2P', 1_196_000, 0, '', '1,78936E+12'],
        ['2026-09-12', '', 'KOMPYUTER', 'Savdo tushumi', 'Naqd', 2_700_000, 0, '', '1,78936E+12'],
        ['2026-09-12', '', 'PODVAL', 'Savdo tushumi', 'Naqd', 1_000_000, 0, '', '1,78936E+12'],
        ['2026-09-12', '', '', 'Oshxona', 'Naqd', 0, 6_000, '', '1,78936E+12'],
        ['2026-09-12', '', '', 'Oshxona', 'Naqd', 0, 35_000, '', '1,78936E+12'],
        ['2026-09-13', '', 'KOMPYUTER', 'Savdo tushumi', 'Naqd', 900_000, 0, '', '1,78936E+12'],
      ]),
    ]);
    const keys = plan.rows.map((row) => row.batchKey);
    // Bir kunda bir nuqtaning kirimlari — bitta savdo.
    expect(keys[0]).toBe(keys[1]);
    // Boshqa nuqta, chiqimlar va boshqa kun — alohida.
    expect(new Set(keys).size).toBe(5);
    expect(plan.skipped[0]).toMatch(/ID ustuni Excel tomonidan buzilgan/);
  });

  it('«Naqd -> Dollar» ni o‘tkazma deb oladi va ikki summani ajratadi', () => {
    const plan = planTransactions([
      sheet([['2026-08-03', '', 'Transfer', "O'tkazma", 'Naqd -> Dollar', 100, 1_260_000, '', '99']]),
    ]);

    const row = plan.rows[0]!;
    expect(row.kind).toBe('transfer');
    expect(row.accountName).toBe('Naqd');
    expect(row.counterAccountName).toBe('Dollar');
    expect(row.outAmount).toBe(1_260_000);
    expect(row.inAmount).toBe(100);
    // O'tkazmada nuqta va kategoriya ishlatilmaydi — ular yaratilmasligi kerak.
    expect(plan.points.size).toBe(0);
    expect(plan.categories.size).toBe(0);
    expect([...plan.accounts.keys()].sort()).toEqual(['Dollar', 'Naqd']);
  });

  it('nomlarni necha marta uchraganini sanaydi', () => {
    const plan = planTransactions([
      sheet([
        ['2026-08-01', '', 'Chorsu', 'Savdo tushumi', 'Naqd', 100, 0, '', '1'],
        ['2026-08-02', '', 'Chorsu', 'Savdo tushumi', 'Naqd', 200, 0, '', '2'],
        ['2026-08-03', '', 'Yunusobod', 'Savdo tushumi', 'Bank', 300, 0, '', '3'],
      ]),
    ]);

    expect(plan.points.get('Chorsu')).toBe(2);
    expect(plan.points.get('Yunusobod')).toBe(1);
    expect(plan.accounts.get('Naqd')).toBe(2);
  });

  it('sanasiz va summasiz qatorlarni sababi bilan tashlaydi', () => {
    const plan = planTransactions([
      sheet([
        ['xato sana', '', 'Chorsu', 'Savdo', 'Naqd', 100, 0, '', '1'],
        ['2026-08-01', '', 'Chorsu', 'Savdo', 'Naqd', 0, 0, '', '2'],
        ['2026-08-01', '', 'Chorsu', 'Savdo', '', 100, 0, '', '3'],
      ]),
    ]);

    expect(plan.rows).toHaveLength(0);
    expect(plan.skipped).toHaveLength(3);
    expect(plan.skipped[0]).toContain('sana');
    expect(plan.skipped[2]).toContain('to‘lov turi');
  });

  it('«Data» varag‘idagi firmalarni topadi', () => {
    const data: Sheet = {
      name: 'Data',
      rows: [
        ['Firmalar', 'Sotish nuqtalari'].map(cell),
        ['Smartmiz', 'Chorsu'].map(cell),
        ['Greenpen', ''].map(cell),
      ],
    };
    const plan = planTransactions([
      data,
      sheet([['2026-08-01', '', 'Chorsu', 'Savdo', 'Naqd', 100, 0, '', '1']]),
    ]);
    expect(plan.firms).toEqual(['Smartmiz', 'Greenpen']);
  });
});

describe('usageFromRows', () => {
  const row = (kind: 'income' | 'expense' | 'transfer', accountName: string) =>
    ({
      rowNumber: 1,
      date: '2026-08-01',
      batchKey: 'b',
      kind,
      pointName: '',
      categoryName: '',
      accountName,
      counterAccountName: '',
      inAmount: 0,
      outAmount: 0,
      note: '',
    }) as const;

  it('faqat kirimda uchragan usulni «income» deb belgilaydi', () => {
    const usage = usageFromRows([row('income', 'Uzcard'), row('income', 'Uzcard')]);
    expect(usage.get('uzcard')).toBe('income');
  });

  it('faqat chiqimda uchragan usulni «expense» deb belgilaydi', () => {
    expect(usageFromRows([row('expense', 'Bank')]).get('bank')).toBe('expense');
  });

  it('ikkalasida uchrasa «both»', () => {
    const usage = usageFromRows([row('income', 'Naqd'), row('expense', 'Naqd')]);
    expect(usage.get('naqd')).toBe('both');
  });

  it('o‘tkazma hisobga olinmaydi', () => {
    // `Naqd -> Bank` dagi Bank kirim usuli degani emas: o'tkazma formasi
    // baribir haqiqiy hisoblar ro'yxatidan foydalanadi.
    const usage = usageFromRows([row('transfer', 'Naqd'), row('expense', 'Bank')]);
    expect(usage.has('naqd')).toBe(false);
    expect(usage.get('bank')).toBe('expense');
  });
});

describe('originalAmount', () => {
  it('izohdagi asl dollar summasi va kursini o‘qiydi', () => {
    // Eski dasturda ustunga so'm yozilgan, asl summa izohga qo'shilgan.
    const found = originalAmount('konditsioner (Aslida: $800 @ 12004.75)', 9_603_800);
    expect(found).toEqual({ amount: 800, rate: 12004.75, baseAmount: 9_603_800 });
  });

  it('yaxlitlash farqiga toqat qiladi', () => {
    expect(originalAmount('(Aslida: $300 @ 12051.71)', 3_615_512.9999999995)?.amount).toBe(300);
  });

  it('ko‘paytma summaga mos kelmasa ishonmaydi', () => {
    // Bu eng xavfli holat: noto'g'ri o'qilgan kurs summani 12 000 barobar
    // buzib yuborardi, shuning uchun tekshirilmagan marker rad etiladi.
    expect(originalAmount('(Aslida: $800 @ 12004.75)', 500_000)).toBeNull();
  });

  it('markersiz izohda null', () => {
    expect(originalAmount('1000dollar', 12_110_000)).toBeNull();
    expect(originalAmount('', 340)).toBeNull();
  });

  it('markerning o‘zi borligini alohida bilish mumkin', () => {
    expect(hasOriginalMarker('nozimga qarz (Aslida: $2500 @ 11993.53)')).toBe(true);
    expect(hasOriginalMarker('600 dollar')).toBe(false);
  });

  it('takrorlangan markerda birinchisini oladi', () => {
    const note = 'nozimga qarz (Aslida: $2500 @ 11993.53) (Aslida: $2500 @ 11993.53)';
    expect(originalAmount(note, 29_983_825)?.amount).toBe(2500);
  });
});
