/**
 * Kirim/chiqim varag'ini tahlil qilish — sof mantiq.
 *
 * Ustunlar: Sana · Firma · Savdo nuqtasi · Kategoriya · To'lov turi · Kirim ·
 * Chiqim · Izoh · ID
 *
 * Ikki nozik joyi bor:
 *  - `To'lov turi` da `Naqd -> Dollar` ko'rinishi uchrasa, bu o'tkazma:
 *    chapdagi hisobdan «Chiqim», o'ngdagisiga «Kirim» tushadi. Summalar
 *    har xil bo'lishi mumkin — valyuta almashinuvi shunday yoziladi;
 *  - `ID` ustuni bir xil bo'lgan satrlar BITTA yozuv: bitta savdodan
 *    tushgan pul bir necha to'lov turiga bo'lingan.
 */

import { toIsoDate } from '@/shared/dates';
import type { AccountUsage } from '@/shared/types';
import type { Cell, Sheet } from './source';

/** `1,78936E+12`, `1.79E+12` — Excel ilmiy ko'rinishi (raqam yo'qotilgan). */
const SCIENTIFIC_ID = /^-?\d+(?:[.,]\d+)?e[+-]?\d+$/i;

export type TxKind = 'income' | 'expense' | 'transfer';

export interface TxRowPlan {
  /** Faylda nechanchi qator — xato xabarlarida shu ko'rsatiladi. */
  rowNumber: number;
  date: string;
  /** Bitta yozuvga tegishli satrlar bir xil kalitga ega. */
  batchKey: string;
  kind: TxKind;
  pointName: string;
  categoryName: string;
  /** Pul chiqadigan (yoki tushadigan) hisob. */
  accountName: string;
  /** Faqat o'tkazmada: pul tushadigan hisob. */
  counterAccountName: string;
  /** Butun birlikdagi summalar — hisob valyutasi keyin aniqlanadi. */
  inAmount: number;
  outAmount: number;
  note: string;
}

export interface TxImportPlan {
  rows: TxRowPlan[];
  /** O'qib bo'lmagan qatorlar sababi bilan. */
  skipped: string[];
  /** Faylda uchragan nomlar va necha marta uchragani. */
  points: Map<string, number>;
  categories: Map<string, number>;
  accounts: Map<string, number>;
  /** `Data` varag'idagi firmalar ro'yxati (bo'lsa). */
  firms: string[];
  range: { start: string; end: string } | null;
}

/** O'tkazma satrlarida nuqta va kategoriya o'rniga shu so'zlar turadi. */
const TRANSFER_WORDS = new Set(['transfer', "o'tkazma", 'otkazma']);

const text = (cell: Cell | undefined): string => {
  const value = cell?.value;
  return value === null || value === undefined ? '' : String(value).trim();
};

function numberOf(cell: Cell | undefined): number {
  const value = cell?.value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** Excel sanani seriya raqami sifatida ham berishi mumkin. */
function dateOf(cell: Cell | undefined, timeZone: string): string | null {
  const value = cell?.value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = Math.round((value - 25569) * 86_400_000);
    return toIsoDate(new Date(ms), 'UTC');
  }
  return toIsoDate(text(cell), timeZone);
}

function bump(map: Map<string, number>, name: string): void {
  const key = name.trim();
  if (key === '') return;
  map.set(key, (map.get(key) ?? 0) + 1);
}

function findHeader(sheet: Sheet): { row: number; columns: Map<string, number> } | null {
  for (const [index, row] of sheet.rows.entries()) {
    if (!row) continue;
    const labels = row.map((cell) => text(cell).toUpperCase());
    if (!labels.includes('SANA')) continue;
    const columns = new Map<string, number>();
    labels.forEach((label, column) => {
      if (label !== '') columns.set(label, column);
    });
    return { row: index, columns };
  }
  return null;
}

/** `Data` varag'idagi firmalar ustuni — yangi nuqtalarni biriktirish uchun taklif. */
function readFirms(sheets: readonly Sheet[]): string[] {
  const found: string[] = [];
  for (const sheet of sheets) {
    if (findHeader(sheet)) continue;
    const first = sheet.rows[0];
    if (!first) continue;
    const column = first.findIndex((cell) => text(cell).toUpperCase().startsWith('FIRMA'));
    if (column < 0) continue;
    for (let index = 1; index < sheet.rows.length; index += 1) {
      const name = text(sheet.rows[index]?.[column]);
      if (name !== '' && !found.includes(name)) found.push(name);
    }
  }
  return found;
}

export function planTransactions(sheets: readonly Sheet[], timeZone = 'UTC'): TxImportPlan {
  const plan: TxImportPlan = {
    rows: [],
    skipped: [],
    points: new Map(),
    categories: new Map(),
    accounts: new Map(),
    firms: readFirms(sheets),
    range: null,
  };

  const found = sheets.map((item) => ({ item, header: findHeader(item) })).find((entry) => entry.header);
  if (!found?.header) return plan;
  const { item: sheet, header } = found;

  const column = (name: string): number | undefined => header.columns.get(name);
  const dateColumn = column('SANA');
  const pointColumn = column('SAVDO NUQTASI');
  const categoryColumn = column('KATEGORIYA');
  const accountColumn = column("TO'LOV TURI") ?? column('TO‘LOV TURI') ?? column('TOLOV TURI');
  const inColumn = column('KIRIM');
  const outColumn = column('CHIQIM');
  const noteColumn = column('IZOH');
  const idColumn = column('ID');

  if (dateColumn === undefined || accountColumn === undefined || inColumn === undefined || outColumn === undefined) {
    return plan;
  }

  let first: string | null = null;
  let last: string | null = null;

  let warnedBrokenId = false;
  for (let index = header.row + 1; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index];
    if (!row) continue;
    const rowNumber = index + 1;

    const accountName = text(row[accountColumn]);
    const inAmount = numberOf(row[inColumn]);
    const outAmount = numberOf(row[outColumn]);
    if (accountName === '' && inAmount === 0 && outAmount === 0) continue;

    const date = dateOf(row[dateColumn], timeZone);
    if (!date) {
      plan.skipped.push(`${rowNumber}-qator: sana o‘qilmadi`);
      continue;
    }

    const pointName = pointColumn === undefined ? '' : text(row[pointColumn]);
    const categoryName = categoryColumn === undefined ? '' : text(row[categoryColumn]);
    const note = noteColumn === undefined ? '' : text(row[noteColumn]);
    const id = idColumn === undefined ? '' : text(row[idColumn]);
    // Excel uzun raqamni `1,78936E+12` ko'rinishiga o'tkazib yaxlitlaydi —
    // shunda yuzlab turli yozuvlar bitta «ID» ga tushib qoladi. Bunday ID
    // ishonchsiz, unga qarab guruhlanmaydi.
    const idBroken = id !== '' && SCIENTIFIC_ID.test(id);
    if (idBroken && !warnedBrokenId) {
      warnedBrokenId = true;
      plan.skipped.unshift(
        'ID ustuni Excel tomonidan buzilgan (masalan «' +
          id +
          '») — ID hisobga olinmadi: kirimlar sana va savdo nuqtasi bo‘yicha, qolganlari alohida yozuv bo‘lib guruhlandi.',
      );
    }
    /**
     * Guruh kaliti. Bitta guruh — bitta savdo, bir necha to'lov turiga
     * bo'lingan. Shuning uchun ID bir xil bo'lsa ham sana, tur, nuqta va
     * kategoriya farq qilsa — bu boshqa yozuv (aks holda kirim chiqim bilan,
     * bir kun boshqa kun bilan bir guruhga tushib qolardi).
     */
    const keyFor = (kind: 'income' | 'expense' | 'transfer'): string => {
      if (id !== '' && !idBroken) return [id, date, kind, pointName, categoryName].join('|');
      if (idBroken && kind === 'income') return ['~', date, kind, pointName, categoryName].join('|');
      return `r${rowNumber}`;
    };

    const arrow = accountName.includes('->') || accountName.includes('\u2192');
    const marked =
      TRANSFER_WORDS.has(categoryName.toLowerCase().replace('\u2018', "'")) ||
      TRANSFER_WORDS.has(pointName.toLowerCase().replace('\u2018', "'"));

    if (arrow || (marked && accountName !== '')) {
      const [fromName = '', toName = ''] = accountName.split(/->|\u2192/).map((part) => part.trim());
      if (fromName === '' || toName === '') {
        plan.skipped.push(`${rowNumber}-qator: o‘tkazmaning ikkinchi kassasi ko‘rsatilmagan`);
        continue;
      }
      if (outAmount <= 0 || inAmount <= 0) {
        plan.skipped.push(`${rowNumber}-qator: o‘tkazma summasi noto‘g‘ri`);
        continue;
      }
      bump(plan.accounts, fromName);
      bump(plan.accounts, toName);
      plan.rows.push({
        rowNumber,
        date,
        batchKey: keyFor('transfer'),
        kind: 'transfer',
        pointName: '',
        categoryName: '',
        accountName: fromName,
        counterAccountName: toName,
        inAmount,
        outAmount,
        note,
      });
    } else {
      if (accountName === '') {
        plan.skipped.push(`${rowNumber}-qator: to‘lov turi ko‘rsatilmagan`);
        continue;
      }
      if (inAmount <= 0 && outAmount <= 0) {
        plan.skipped.push(`${rowNumber}-qator: summa nol`);
        continue;
      }
      bump(plan.accounts, accountName);
      if (pointName !== '') bump(plan.points, pointName);
      if (categoryName !== '') bump(plan.categories, categoryName);
      plan.rows.push({
        rowNumber,
        date,
        batchKey: keyFor(inAmount > 0 ? 'income' : 'expense'),
        kind: inAmount > 0 ? 'income' : 'expense',
        pointName,
        categoryName,
        accountName,
        counterAccountName: '',
        inAmount,
        outAmount,
        note,
      });
    }

    if (!first || date < first) first = date;
    if (!last || date > last) last = date;
  }

  if (first && last) plan.range = { start: first, end: last };
  return plan;
}

/**
 * Har bir hisob fayl ichida qayerda ishlatilganini aniqlaydi.
 *
 * Eski faylda kirim va chiqim yo'llari boshqa-boshqa: pul Uzcard orqali
 * KELADI, chiqim esa Bankdan bo'ladi. Buni qo'lda sozlab chiqish o'rniga
 * fayldan o'qib olamiz. O'tkazma hisobga olinmaydi — `Naqd -> Bank` dagi
 * Bank kirim usuli degani emas.
 */
export function usageFromRows(rows: readonly TxRowPlan[]): Map<string, AccountUsage> {
  const seen = new Map<string, { income: boolean; expense: boolean }>();
  const key = (name: string): string => name.trim().toLowerCase();
  for (const row of rows) {
    if (row.kind === 'transfer' || row.accountName === '') continue;
    const entry = seen.get(key(row.accountName)) ?? { income: false, expense: false };
    if (row.kind === 'income') entry.income = true;
    else entry.expense = true;
    seen.set(key(row.accountName), entry);
  }

  const result = new Map<string, AccountUsage>();
  for (const [name, entry] of seen) {
    if (entry.income && !entry.expense) result.set(name, 'income');
    else if (entry.expense && !entry.income) result.set(name, 'expense');
    else result.set(name, 'both');
  }
  return result;
}

/**
 * Izohdagi asl valyuta summasi: «konditsioner (Aslida: $800 @ 12004.75)».
 *
 * Eski dasturda dollarda kiritilgan chiqim SO'MGA o'girilib yozilgan, asl
 * summa esa izohga qo'shib qo'yilgan. Ya'ni bunday qatorda ustundagi son —
 * so'm, hisob esa dollar hisobi. Marker bo'lmasa ustundagi son hisobning
 * o'z valyutasida (masalan $340) — bitta faylda ikkalasi ham uchraydi.
 *
 * Ko'paytma ustundagi songa mos kelmasa `null` qaytariladi: noto'g'ri
 * o'qilgan kurs summani 12 000 barobar buzib yuborardi.
 */
export interface OriginalAmount {
  /** Hisobning o'z valyutasida (800). */
  amount: number;
  /** Yozuv paytida ishlatilgan kurs (12004.75). */
  rate: number;
  /** Hisobot valyutasidagi ekvivalent — fayldagi ustun qiymati. */
  baseAmount: number;
}

/** «Aslida» markeri umuman bormi — mos kelmasa ham. */
export function hasOriginalMarker(note: string): boolean {
  return /\(\s*aslida\s*:/i.test(note);
}

export function originalAmount(note: string, columnAmount: number): OriginalAmount | null {
  const found = /\(\s*aslida\s*:?\s*\$?\s*([\d\s.,]+?)\s*@\s*([\d\s.,]+?)\s*\)/i.exec(note);
  if (!found) return null;

  // Bo'shliq va minglik vergul olib tashlanadi, o'nlik nuqta qoladi.
  const decimal = (raw: string): number => Number(raw.replace(/[\s,]/g, ''));
  const amount = decimal(found[1]!);
  const rate = decimal(found[2]!);
  if (!Number.isFinite(amount) || !Number.isFinite(rate) || amount <= 0 || rate <= 0) return null;

  // Yaxlitlash farqi bo'lishi mumkin, shuning uchun qat'iy tenglik emas.
  if (Math.abs(amount * rate - columnAmount) > Math.max(2, Math.abs(columnAmount) * 0.001)) return null;

  return { amount, rate, baseAmount: columnAmount };
}
