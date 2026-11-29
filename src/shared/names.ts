/**
 * Nomlarni solishtirish: bir xil yoki juda o'xshash nomlar (katta-kichik harf,
 * apostrof turi, ortiqcha bo'shliq, oxiridagi raqam, bitta harf xatosi)
 * dublikat bo'lib ketmasligi uchun.
 */

/** Taqqoslash uchun nom: kichik harf, apostroflarsiz, faqat harf va raqam. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ʻʼ‘’`´']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Oxiridagi raqamsiz shakl: «Brilog o'yinchoq 1» → «briloguyinchoq». */
function withoutTrailingNumber(normalized: string): string {
  return normalized.replace(/\d+$/u, '');
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const value = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

export type NameMatch = { kind: 'same' | 'similar'; name: string };

/** `name` mavjud nomlardan biriga mos keladimi. Avval aynan bir xil, keyin o'xshash. */
export function findNameMatch(name: string, existing: readonly string[]): NameMatch | null {
  const target = normalizeName(name);
  if (target === '') return null;
  let similar: string | null = null;
  for (const other of existing) {
    const norm = normalizeName(other);
    if (norm === target) return { kind: 'same', name: other };
    if (similar) continue;
    const a = withoutTrailingNumber(target);
    const b = withoutTrailingNumber(norm);
    // «X» va «X 1» — o'xshash; «Temp 0» va «Temp 1» ham (ikkalasi raqamli) — o'xshash.
    if (a !== '' && a === b) {
      similar = other;
      continue;
    }
    // Bitta harf xatosi (uzunroq nomlarda): «Humo» ≠ «Hamo» emas, lekin «Kompyuter» ≈ «Kompyter».
    if (target.length >= 6 && norm.length >= 6 && editDistance(target, norm, 1) <= 1) similar = other;
  }
  return similar ? { kind: 'similar', name: similar } : null;
}
