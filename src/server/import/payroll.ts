/**
 * Excel'dagi oylik varag'ini tahlil qilish — sof mantiq.
 *
 * Ilova ichidagi import ham, buyruq satridagi skript ham AYNAN shu
 * funksiyalardan foydalanadi, shuning uchun ikkalasi bir xil natija beradi.
 */

import { parseAmountToMinor } from '@/shared/money';
import type { Cell, Sheet } from './source';

const MONTHS = [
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

/** «AVGUST», «Iyul», «avgust 2026» — hammasidan oy raqamini topadi. */
export function monthNumber(input: string): number | null {
  const normalized = input.trim().toLowerCase().replace(/['\u2018\u2019`]/g, '');
  for (const [index, name] of MONTHS.entries()) {
    if (normalized === name || normalized.startsWith(`${name} `)) return index + 1;
  }
  const short: Record<string, number> = { yanv: 1, fev: 2, apr: 4, sen: 9, okt: 10, noy: 11, dek: 12 };
  for (const [prefix, number] of Object.entries(short)) {
    if (normalized.startsWith(prefix)) return number;
  }
  return null;
}

const periodOf = (year: number, month: number): string => `${year}-${String(month).padStart(2, '0')}`;

function text(cell: Cell | undefined): string {
  const value = cell?.value;
  return value === null || value === undefined ? '' : String(value).trim();
}

function numberOf(cell: Cell | undefined): number {
  const value = cell?.value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

const toMinor = (cell: Cell | undefined, currency: string): number =>
  parseAmountToMinor(String(numberOf(cell)), currency);

export interface RowPlan {
  name: string;
  /** Formula bo'lsa foizli, qo'lda yozilgan son bo'lsa fiksli. */
  percent: boolean;
  totalMinor: number;
  deductions: { name: string; amountMinor: number }[];
  earnings: { period: string; amountMinor: number }[];
  paidMinor: number;
}

export interface SheetPlan {
  sheetName: string;
  period: string;
  deductionNames: string[];
  rows: RowPlan[];
  /** Hisob-kitob varaqdagi natija bilan mos kelmagan satrlar. */
  mismatches: string[];
}

function findHeader(sheet: Sheet): { row: number; columns: Map<string, number> } | null {
  for (const [index, row] of sheet.rows.entries()) {
    if (!row) continue;
    if (!row.some((cell) => text(cell).toUpperCase().replace(/\./g, '') === 'FISH')) continue;
    const columns = new Map<string, number>();
    row.forEach((cell, column) => {
      const label = text(cell).toUpperCase().replace(/\./g, '');
      if (label !== '') columns.set(label, column);
    });
    return { row: index, columns };
  }
  return null;
}

/**
 * To'langan summa «QOLGAN» ustunidan chiqariladi: u `=K12-8062000`
 * ko'rinishida yozilgan, ya'ni ayiriluvchi — haqiqatda berilgan pul.
 */
function paidOf(cell: Cell | undefined, currency: string): number {
  if (!cell?.formula) return 0;
  const match = /^\s*[A-Z]+\d+\s*-\s*([\d\s.,]+)\s*$/.exec(cell.formula);
  return match ? parseAmountToMinor(match[1]!.replace(/\s/g, ''), currency) : 0;
}

export function planSheet(sheet: Sheet, year: number, currency: string): SheetPlan | null {
  const header = findHeader(sheet);
  if (!header) return null;

  // Ustunlar nomining BOSHLANISHI bo'yicha topiladi: varaqlarda bir xil
  // ustun goh «UMUMIY QARZ», goh «UMUMIY QARZDOR» deb yozilgan.
  const column = (prefix: string): number | undefined => {
    for (const [label, index] of header.columns) {
      if (label.startsWith(prefix)) return index;
    }
    return undefined;
  };

  const nameColumn = column('FISH')!;
  const debtColumn = column('UMUMIY QARZ');
  const totalColumn = column('JAMI OYLIK');
  const payableColumn = column('OLISH KERAK');
  const remainingColumn = column('QOLGAN');
  if (debtColumn === undefined || totalColumn === undefined) return null;

  const headerRow = sheet.rows[header.row]!;

  // «UMUMIY QARZ» bilan «JAMI OYLIK» orasidagilar — oy ustunlari.
  const rawMonths: { index: number; month: number }[] = [];
  for (let index = debtColumn + 1; index < totalColumn; index += 1) {
    const month = monthNumber(text(headerRow[index]));
    if (month !== null) rawMonths.push({ index, month });
  }

  // Varaq qaysi oyniki: nomidan, bo'lmasa oxirgi oy ustunidan. CSV'da varaq
  // nomi fayl nomi bo'lib qoladi, shuning uchun ikkinchi yo'l kerak.
  const sheetMonth = monthNumber(sheet.name) ?? rawMonths[rawMonths.length - 1]?.month ?? null;
  if (sheetMonth === null) return null;

  const period = periodOf(year, sheetMonth);

  // Ism bilan «UMUMIY QARZ» orasidagi hamma narsa — ushlab qolish ustuni.
  const deductionColumns: { index: number; name: string }[] = [];
  for (let index = nameColumn + 1; index < debtColumn; index += 1) {
    const label = text(headerRow[index]);
    if (label !== '') deductionColumns.push({ index, name: label });
  }

  // Sarlavhadagi oy varaq oyidan keyin bo'lsa — u o'tgan yilniki
  // (yanvar varag'idagi «DEKABR» kabi).
  const monthColumns = rawMonths.map((item) => ({
    index: item.index,
    period: periodOf(item.month > sheetMonth ? year - 1 : year, item.month),
  }));

  const rows: RowPlan[] = [];
  const mismatches: string[] = [];

  for (let index = header.row + 1; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index];
    if (!row) continue;
    const name = text(row[nameColumn]);
    if (name === '' || name.toUpperCase() === 'JAMI') continue;

    const totalCell = row[totalColumn];
    const totalMinor = toMinor(totalCell, currency);
    const percent = totalCell?.hasFormula === true;

    const deductions = deductionColumns
      .map((column) => ({ name: column.name, amountMinor: toMinor(row[column.index], currency) }))
      .filter((item) => item.amountMinor !== 0);

    let earnings = monthColumns
      .map((column) => ({ period: column.period, amountMinor: toMinor(row[column.index], currency) }))
      .filter((item) => item.amountMinor !== 0);

    // Fiksli xodimda oy ustunlari bo'sh, summa to'g'ridan-to'g'ri yozilgan.
    const earned = earnings.reduce((sum, item) => sum + item.amountMinor, 0);
    if (earned !== totalMinor) {
      if (percent && earned !== 0) {
        mismatches.push(`${sheet.name} · ${name}: oylar yig‘indisi ${earned}, «jami oylik» ${totalMinor}`);
      }
      earnings = totalMinor === 0 ? [] : [{ period, amountMinor: totalMinor }];
    }

    // Varaqdagi «OLISH KERAK OYLIK» bilan solishtiramiz — mos kelmasa
    // ko'chirishda nimadir noto'g'ri o'qilgan.
    const deducted = deductions.reduce((sum, item) => sum + item.amountMinor, 0);
    if (payableColumn !== undefined) {
      const expected = toMinor(row[payableColumn], currency);
      if (expected !== totalMinor - deducted) {
        mismatches.push(
          `${sheet.name} · ${name}: olish kerak ${totalMinor - deducted}, jadvalda ${expected}`,
        );
      }
    }

    const paidMinor = remainingColumn === undefined ? 0 : paidOf(row[remainingColumn], currency);
    rows.push({ name, percent, totalMinor, deductions, earnings, paidMinor });
  }

  return {
    sheetName: sheet.name,
    period,
    deductionNames: deductionColumns.map((column) => column.name),
    rows,
    mismatches,
  };
}

export interface StaffPlan {
  name: string;
  percent: boolean;
  baseSalaryMinor: number;
  sortOrder: number;
}

export function collectStaff(plans: readonly SheetPlan[]): StaffPlan[] {
  const staff = new Map<string, StaffPlan>();
  let order = 0;

  // Varaqlar eskidan yangiga qarab yuriladi. Xodim FIKSLI hisoblanadi, agar
  // bironta varaqda «jami oylik» qo'lda yozilgan bo'lsa — o'qituvchinikida u
  // har doim formula. Oxirgi varaqqa qarash yaramaydi: to'ldirilmagan oyda
  // formulalar hammada turadi va hamma foizli bo'lib ko'rinadi.
  for (const plan of [...plans].sort((a, b) => a.period.localeCompare(b.period))) {
    for (const row of plan.rows) {
      const existing = staff.get(row.name);
      const typed = !row.percent && row.totalMinor !== 0;
      staff.set(row.name, {
        name: row.name,
        percent: typed ? false : (existing?.percent ?? row.percent),
        // Fiksli stavka — eng so'nggi qo'lda yozilgan summa.
        baseSalaryMinor: typed ? row.totalMinor : (existing?.baseSalaryMinor ?? 0),
        sortOrder: existing?.sortOrder ?? (order += 10),
      });
    }
  }
  return [...staff.values()].sort((a, b) => a.sortOrder - b.sortOrder);
}
