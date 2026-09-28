/**
 * Kirishdan keyingi qaytish manzili — faqat ilova ICHIDAGI yo'l.
 *
 * Oddiy `startsWith('/')` yetarli emas: brauzer va `new URL` `\` ni `/` deb
 * tushunadi, ya'ni `/\evil.com` aslida `//evil.com` — begona sayt. Shuning
 * uchun manzil soxta asosga nisbatan tahlil qilinadi va natija o'sha
 * asosda qolganiga ishonch hosil qilinadi.
 */

const BASE = 'http://ilova.invalid';

export function safeRedirectPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '' || raw.length > 512) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  // Teskari chiziq va boshqaruv belgilari (tab, yangi qator) — hiyla belgisi.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;

  try {
    const url = new URL(raw, BASE);
    if (url.origin !== BASE) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}
