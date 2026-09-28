/**
 * Minimal `.xlsx` o'qigich — tashqi kutubxonasiz.
 *
 * Loyihada boshqa hech qanday og'ir bog'liqlik yo'q, shuning uchun bitta
 * import uchun kutubxona qo'shilmadi. Kerak bo'lgani ozgina: ZIP ichidan
 * varaq XML'larini olish va katak qiymatlarini o'qish.
 *
 * Formulaning MATNI ham, BORLIGI ham qaytariladi. Excel «umumiy» (shared)
 * formulani faqat birinchi katakda to'liq yozadi, qolganlarida matnsiz
 * qoldiradi — shuning uchun ikkalasi alohida kerak.
 */

import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

export interface Cell {
  value: string | number | null;
  hasFormula: boolean;
  formula: string | null;
}

export interface Sheet {
  name: string;
  /** `rows[qator][ustun]`. Bo'sh kataklar `undefined`. */
  rows: (Cell | undefined)[][];
}

/**
 * Ochilgan ma'lumotning umumiy chegarasi. Siqilgan XML ~10-20 marta kichrayadi,
 * 3 MB lik haqiqiy fayl bunga yetmaydi; «zip-bomba» esa (bir necha MB dan
 * gigabaytlar) shu yerda to'xtaydi va server xotirasi to'lmaydi.
 */
export const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 1000;

const tooBig = (): Error => new Error('Fayl ochilganda juda katta — bu haqiqiy .xlsx emasga o‘xshaydi');

/** ZIP markaziy katalogini o'qib, fayllarni nom bo'yicha qaytaradi. */
export function unzip(buffer: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let budget = MAX_UNZIPPED_BYTES;

  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('ZIP tuzilmasi topilmadi — fayl .xlsx emasmi?');

  const count = buffer.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw tooBig();
  let offset = buffer.readUInt32LE(end + 16);

  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);

    // Mahalliy sarlavhaning uzunligi markaziydan farq qilishi mumkin.
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(start, start + compressedSize);
    let content: Buffer;
    if (method === 0) {
      content = raw;
    } else {
      try {
        content = inflateRawSync(raw, { maxOutputLength: Math.max(budget, 1) });
      } catch (error) {
        if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooBig();
        throw error;
      }
    }
    budget -= content.length;
    if (budget < 0) throw tooBig();
    files.set(name, content);

    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, '&');
}

/** Matnlar varaqda emas, umumiy jadvalda saqlanadi. */
function sharedStrings(files: Map<string, Buffer>): string[] {
  const xml = files.get('xl/sharedStrings.xml');
  if (!xml) return [];
  return [...xml.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) =>
    [...match[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => unescapeXml(t[1]!)).join(''),
  );
}

/** `C12` → 2 (nolinchi asosda). */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)![0];
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function readSheet(xml: string, strings: readonly string[]): (Cell | undefined)[][] {
  const rows: (Cell | undefined)[][] = [];

  for (const rowMatch of xml.matchAll(/<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowIndex = Number(rowMatch[1]) - 1;
    const cells: (Cell | undefined)[] = [];

    // Atributlar DANGASA olinadi: ochko'z shablon bo'sh katakning yopuvchi
    // qiyaligini ham yutib, keyingi kataklarni bittaga surib yuboradi.
    for (const cell of rowMatch[2]!.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1]!;
      const body = cell[2] ?? '';
      const ref = /r="([A-Z]+\d+)"/.exec(attrs);
      if (!ref) continue;

      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
      const hasFormula = /<f[\s>/]/.test(body);
      const formula = /<f[^>]*>([\s\S]*?)<\/f>/.exec(body)?.[1];
      const raw = /<v[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1];

      let value: string | number | null = null;
      if (inline !== undefined) value = unescapeXml(inline);
      else if (raw !== undefined) {
        if (type === 's') value = strings[Number(raw)] ?? '';
        else if (type === 'str' || type === 'e') value = unescapeXml(raw);
        else value = Number(raw);
      }

      cells[colIndex(ref[1]!)] = { value, hasFormula, formula: formula ? unescapeXml(formula) : null };
    }
    rows[rowIndex] = cells;
  }
  return rows;
}

export function readWorkbook(path: string): Sheet[] {
  return readWorkbookFromBuffer(readFileSync(path));
}

export function readWorkbookFromBuffer(data: Buffer): Sheet[] {
  const files = unzip(data);
  const strings = sharedStrings(files);

  const relsXml = files.get('xl/_rels/workbook.xml.rels');
  if (!relsXml) throw new Error('Kitob tuzilmasi topilmadi');
  const rels = new Map(
    [...relsXml.toString('utf8').matchAll(/<Relationship([^>]*)\/>/g)].map((match) => [
      /Id="([^"]+)"/.exec(match[1]!)![1]!,
      /Target="([^"]+)"/.exec(match[1]!)![1]!,
    ]),
  );

  const book = files.get('xl/workbook.xml')!.toString('utf8');
  return [...book.matchAll(/<sheet([^>]*)\/>/g)].map((match) => {
    const attrs = match[1]!;
    const name = unescapeXml(/name="([^"]+)"/.exec(attrs)![1]!);
    const target = rels.get(/r:id="([^"]+)"/.exec(attrs)![1]!)!;
    const path = target.startsWith('xl/') ? target : `xl/${target.replace(/^\//, '')}`;
    return { name, rows: readSheet(files.get(path)!.toString('utf8'), strings) };
  });
}
