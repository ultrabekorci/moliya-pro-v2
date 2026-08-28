import { describe, expect, it } from 'vitest';
import { readSheets } from '../src/server/import/source';
import { planSheet } from '../src/server/import/payroll';

/** Ilova bergan shablon yuklab olingandan keyin qaytadan o'qiladimi. */
describe('shablon CSV import qilinadi', () => {
  const csv = [
    '\u2116;F.I.SH;AVANS;PLASTIK;UMUMIY QARZ;IYUL 2026;AVGUST 2026;JAMI OYLIK;OLISH KERAK OYLIK;QOLGAN',
    '1;Rano opa;0;0;0;0;3000000;3000000;3000000;0',
    '2;Qobilov Ilyosbek;500000;0;500000;1000000;4000000;5000000;4500000;0',
  ].join('\r\n');

  it('varaq nomi oy bo‘lmasa ham oxirgi oy ustunidan davrni topadi', () => {
    // Brauzer faylni «oylik-shablon (2).csv» deb saqlashi mumkin.
    const sheets = readSheets('oylik-shablon (2).csv', Buffer.from(csv, 'utf8'));
    const plan = planSheet(sheets[0]!, 2026, 'UZS');

    expect(plan).not.toBeNull();
    expect(plan!.period).toBe('2026-08');
    expect(plan!.deductionNames).toEqual(['AVANS', 'PLASTIK']);
    expect(plan!.rows).toHaveLength(2);
    expect(plan!.mismatches).toEqual([]);
  });

  it('ikki oyli satrni to‘g‘ri ajratadi', () => {
    const sheets = readSheets('oylik.csv', Buffer.from(csv, 'utf8'));
    const plan = planSheet(sheets[0]!, 2026, 'UZS')!;
    const row = plan.rows[1]!;

    expect(row.earnings).toEqual([
      { period: '2026-07', amountMinor: 100_000_000 },
      { period: '2026-08', amountMinor: 400_000_000 },
    ]);
    expect(row.deductions).toEqual([{ name: 'AVANS', amountMinor: 50_000_000 }]);
  });

  it('faqat bitta oy ustuni bo‘lsa ham ishlaydi', () => {
    const single = [
      '\u2116;F.I.SH;AVANS;UMUMIY QARZ;AVGUST 2026;JAMI OYLIK;OLISH KERAK OYLIK;QOLGAN',
      '1;Rano opa;0;0;3000000;3000000;3000000;0',
    ].join('\r\n');
    const sheets = readSheets('oylik-2026-08.csv', Buffer.from(single, 'utf8'));
    const plan = planSheet(sheets[0]!, 2026, 'UZS')!;

    expect(plan.period).toBe('2026-08');
    expect(plan.rows[0]!.earnings).toEqual([{ period: '2026-08', amountMinor: 300_000_000 }]);
  });
});
