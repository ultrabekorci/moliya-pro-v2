/**
 * Yuklangan faylni bir xil ko'rinishga keltirish.
 *
 * Foydalanuvchi `.xlsx` ni ham, `.csv` ni ham yuklashi mumkin — ikkalasi
 * ham varaqlar to'plamiga aylanadi va keyingi mantiq faylning turini
 * umuman bilmaydi.
 */

import { AppError } from '@/shared/api';
import { readWorkbook, readWorkbookFromBuffer } from './xlsx';
import type { Cell, Sheet } from './xlsx';

export type { Cell, Sheet };

/** Qo'shtirnoq ichidagi ajratgichni to'g'ri o'qiydigan oddiy parser. */
export function parseCsv(text: string, separator = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const source = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Excel o'zbekcha tizimda CSV'ni nuqtali vergul bilan saqlaydi. */
function guessSeparator(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? '';
  return (line.match(/;/g)?.length ?? 0) > (line.match(/,/g)?.length ?? 0) ? ';' : ',';
}

const cellOf = (value: string): Cell => {
  const trimmed = value.trim();
  // Raqamga o'xshasa son qilib beramiz — keyingi mantiq ikkalasini ham tushunadi.
  const numeric = trimmed.replace(/\s/g, '').replace(',', '.');
  const asNumber = numeric === '' ? Number.NaN : Number(numeric);
  return {
    value: Number.isFinite(asNumber) && /^-?[\d\s.,]+$/.test(trimmed) ? asNumber : value,
    hasFormula: false,
    formula: null,
  };
};

export function readSheets(fileName: string, data: Buffer): Sheet[] {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = data.toString('utf8');
    const rows = parseCsv(text, guessSeparator(text));
    return [{ name: fileName.replace(/\.[^.]+$/, ''), rows: rows.map((row) => row.map(cellOf)) }];
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    try {
      return readWorkbookFromBuffer(data);
    } catch (error) {
      // Buzuq yoki shubhali fayl — foydalanuvchi sababini ko'rsin, «server
      // xatosi» emas.
      throw new AppError('VALIDATION', error instanceof Error ? error.message : 'Faylni o‘qib bo‘lmadi');
    }
  }

  throw new Error('Faqat .xlsx va .csv fayllar qabul qilinadi');
}

export { readWorkbook };
