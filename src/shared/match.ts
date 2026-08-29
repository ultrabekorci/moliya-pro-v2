/**
 * Nomlarni taqqoslash — importdagi «mavjudiga bog'lash» taklifi uchun.
 *
 * Fayldagi nom ilovadagidan bir-ikki harf bilan farq qilishi juda ko'p
 * uchraydi: «Perechislenie» va «Perechisleniya», «Do'kon» va «Dokon». Bunday
 * nom yangi yozuv bo'lib qo'shilsa, ma'lumot ikkiga bo'linadi va keyin uni
 * birlashtirish og'ir. Shuning uchun import oldidan o'xshashlari topib
 * beriladi — lekin TANLASHNI foydalanuvchi qiladi: avtomatik birlashtirish
 * xato bo'lsa, buni sezmay qolish mumkin.
 */

export interface NamedRow {
  id: string;
  name: string;
}

/**
 * Taqqoslash uchun soddalashtirilgan ko'rinish: registr, tinish belgilari va
 * apostrof variantlari (`o'`, `oʻ`, `o‘`) e'tiborga olinmaydi — bular bir xil
 * nomni har xil klaviaturada yozishdan kelib chiqadi.
 */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[ʻʼ‘’´'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Levenshtein masofasi — ikki qatorni tenglashtirish uchun kerakli tahrirlar. */
function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  // Butun jadval emas, faqat bitta qator saqlanadi.
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current: number[] = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** `short` — `long` ichida butun so'z bo'lib turibdimi. */
function containsWord(long: string, short: string): boolean {
  let from = 0;
  for (;;) {
    const at = long.indexOf(short, from);
    if (at < 0) return false;
    const before = at === 0 || long[at - 1] === ' ';
    const after = at + short.length === long.length || long[at + short.length] === ' ';
    if (before && after) return true;
    from = at + 1;
  }
}

/** 0 dan 1 gacha: 1 — normallashtirilgandan keyin bir xil. */
export function similarity(a: string, b: string): number {
  const left = normalizeName(a);
  const right = normalizeName(b);
  if (left === '' || right === '') return 0;
  if (left === right) return 1;

  const ratio = 1 - distance(left, right) / Math.max(left.length, right.length);

  // Biri ikkinchisining ichida butun so'z bo'lib tursa ham ehtimol bir narsa:
  // «Naqd» va «Naqd pul». Qisqa bo'lagi kalta bo'lsa hisobga olinmaydi —
  // uch harfli bo'lak juda ko'p nomda uchraydi.
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.length >= 4 && containsWord(long, short)) {
    return Math.max(ratio, 0.62 + 0.38 * (short.length / long.length));
  }
  return ratio;
}

/**
 * Nomga eng o'xshaydigan yozuvlar — eng yaqini birinchi.
 *
 * Faqat ishonchli darajadagilari qaytariladi: ro'yxat uzun bo'lsa u shovqinga
 * aylanadi va foydalanuvchi unga umuman qaramay qo'yadi.
 */
export function similarNames<T extends NamedRow>(
  name: string,
  candidates: readonly T[],
  limit = 3,
  threshold = 0.72,
): T[] {
  return candidates
    .map((row) => ({ row, score: similarity(name, row.name) }))
    .filter((item) => item.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.row);
}
