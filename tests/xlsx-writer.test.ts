import { describe, expect, it } from 'vitest';
import { buildXlsx } from '../src/lib/xlsx-writer';
import { readWorkbookFromBuffer } from '../src/server/import/xlsx';

describe('buildXlsx', () => {
  it('yozilgan ish kitobini loyihaning o‘z o‘quvchisi o‘qiy oladi', () => {
    const bytes = buildXlsx([
      {
        name: 'Firmalar',
        rows: [
          [{ text: 'Firma', bold: true }, { text: 'Kirim', bold: true }],
          ['Baraka & Savdo <1>', { value: 1500000, format: 'money' }],
          ['Jami', { value: 0.253, format: 'percent', bold: true }],
        ],
        widths: [24, 14],
      },
      { name: 'Ikkinchi/varaq', rows: [['salom', 42]] },
    ]);
    const sheets = readWorkbookFromBuffer(Buffer.from(bytes));
    expect(sheets.map((sheet) => sheet.name)).toEqual(['Firmalar', 'Ikkinchi varaq']);
    const first = sheets[0]!.rows;
    expect(first[1]?.[0]?.value).toBe('Baraka & Savdo <1>');
    expect(first[1]?.[1]?.value).toBe(1500000);
    expect(sheets[1]!.rows[0]?.[1]?.value).toBe(42);
  });
});
