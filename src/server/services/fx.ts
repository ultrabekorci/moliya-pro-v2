/**
 * Valyuta kurslari.
 *
 * Tartib: tashkilotning qo'lda kiritgan kursi (aniq sana) → umumiy kesh (aniq
 * sana) → tashqi API → eng yaqin oldingi sana (ikkala manbadan).
 *
 * Barcha natijalar HISOBOT valyutasida (`1 X = rate base`). cbu.uz kurslari
 * so'mga nisbatan, shuning uchun hisobot valyutasi boshqa bo'lsa kross-kurs
 * hisoblanadi.
 *
 * Qo'lda kiritilgan kurs faqat o'z tashkilotiga ta'sir qiladi (`fx_manual_rates`);
 * umumiy `fx_rates` jadvaliga faqat rasmiy manbadan olingan kurs yoziladi.
 * Hech qaysi manba javob bermasa xato qaytariladi — jimgina 0 emas.
 * Internet ishlamasa kursni qo'lda kiritish mumkin.
 */

import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { fxManualRates, fxRates } from '@/db/schema';
import { AppError } from '@/shared/api';
import type { FxRateResult } from '@/shared/api';
import type { CurrencyCode, IsoDate } from '@/shared/types';
import { isIsoDate } from '@/shared/dates';
import { getConfig } from './config';

interface CbuRow {
  Ccy?: string;
  Rate?: string;
  Date?: string;
}

/** `17.08.2026` → `2026-08-17`. */
function parseCbuDate(value: string | undefined, fallback: IsoDate): IsoDate {
  if (!value) return fallback;
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value.trim());
  if (!match) return fallback;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

async function fetchFromCbu(date: IsoDate, currency: CurrencyCode): Promise<FxRateResult | null> {
  const url = `https://cbu.uz/uz/arkhiv-kursov-valyut/json/${encodeURIComponent(currency)}/${date}/`;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(4000),
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) return null;

    const parsed: unknown = await response.json();
    if (!Array.isArray(parsed) || parsed.length === 0) return null;

    const row = parsed[0] as CbuRow;
    const rate = Number(row.Rate);
    if (!Number.isFinite(rate) || rate <= 0) return null;

    return { currency, rate, effectiveDate: parseCbuDate(row.Date, date), source: 'cbu.uz' };
  } catch (error) {
    console.warn('FX fetch failed:', error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * cbu.uz javobi shu server nusxasida qancha eslab qolinadi.
 *
 * Nega kerak: dam olish kunlari (va kurs hali e'lon qilinmagan paytda) cbu.uz
 * so'ralgan sana uchun OLDINGI kunning kursini qaytaradi. U bazaga o'z sanasi
 * bilan yoziladi — so'ralgan sana bilan yozilsa, keyin e'lon qilingan haqiqiy
 * kurs o'rniga eskisi abadiy qolib ketardi. Natijada so'ralgan sana bazada
 * topilmaydi va xotirasiz HAR bir sahifa ochilishi va har bir yozuv saqlanishi
 * cbu.uz'ga qayta murojaat qilardi (8 soniyagacha kutib). Muvaffaqiyatsiz
 * urinish ham eslab qolinadi: sayt javob bermasa, har so'rovda kutib o'tirmaymiz.
 */
const FETCH_MEMO_MS = 30 * 60_000;
const fetchMemo = new Map<string, { at: number; result: Promise<FxRateResult | null> }>();

export function fetchFromCbuOnce(date: IsoDate, currency: CurrencyCode): Promise<FxRateResult | null> {
  const key = `${currency}:${date}`;
  const hit = fetchMemo.get(key);
  if (hit && Date.now() - hit.at < FETCH_MEMO_MS) return hit.result;

  if (fetchMemo.size > 500) fetchMemo.clear();
  // Va'da saqlanadi — bir vaqtda kelgan so'rovlar bitta murojaatni kutadi.
  const result = fetchFromCbu(date, currency).then(async (fetched) => {
    if (fetched) await persist(fetched).catch(() => undefined);
    return fetched;
  });
  fetchMemo.set(key, { at: Date.now(), result });
  return result;
}

async function persist(result: FxRateResult): Promise<void> {
  await db
    .insert(fxRates)
    .values({
      date: result.effectiveDate,
      currency: result.currency,
      rate: result.rate,
      source: result.source,
    })
    .onConflictDoUpdate({
      target: [fxRates.date, fxRates.currency],
      set: { rate: sql`excluded.rate`, source: sql`excluded.source`, fetchedAt: new Date() },
    });
}

async function storedRate(date: IsoDate, currency: CurrencyCode): Promise<FxRateResult | null> {
  const rows = await db
    .select()
    .from(fxRates)
    .where(and(eq(fxRates.date, date), eq(fxRates.currency, currency)))
    .limit(1);
  const row = rows[0];
  return row ? { currency, rate: row.rate, effectiveDate: row.date, source: row.source } : null;
}

async function manualRate(
  organizationId: string,
  date: IsoDate,
  currency: CurrencyCode,
): Promise<FxRateResult | null> {
  const rows = await db
    .select()
    .from(fxManualRates)
    .where(
      and(
        eq(fxManualRates.organizationId, organizationId),
        eq(fxManualRates.date, date),
        eq(fxManualRates.currency, currency),
      ),
    )
    .limit(1);
  const row = rows[0];
  return row ? { currency, rate: row.rate, effectiveDate: row.date, source: 'manual' } : null;
}

/** CBU kurslari (umumiy `fx_rates`) DOIM so'mga nisbatan: 1 birlik = N UZS. */
export const CBU_QUOTE_CURRENCY = 'UZS';

async function nearestShared(date: IsoDate, currency: CurrencyCode): Promise<FxRateResult | null> {
  const rows = await db
    .select()
    .from(fxRates)
    .where(and(eq(fxRates.currency, currency), lte(fxRates.date, date)))
    .orderBy(desc(fxRates.date))
    .limit(1);
  const row = rows[0];
  return row ? { currency, rate: row.rate, effectiveDate: row.date, source: row.source } : null;
}

async function nearestManual(
  organizationId: string,
  date: IsoDate,
  currency: CurrencyCode,
): Promise<FxRateResult | null> {
  const rows = await db
    .select()
    .from(fxManualRates)
    .where(
      and(
        eq(fxManualRates.organizationId, organizationId),
        eq(fxManualRates.currency, currency),
        lte(fxManualRates.date, date),
      ),
    )
    .orderBy(desc(fxManualRates.date))
    .limit(1);
  const row = rows[0];
  return row ? { currency, rate: row.rate, effectiveDate: row.date, source: 'manual' } : null;
}

/**
 * Valyutaning SO'MDAGI kursi umumiy manbadan: aniq sana → cbu.uz → eng
 * yaqin oldingi sana. So'mning o'zi uchun 1.
 */
async function sharedUzsRate(
  date: IsoDate,
  currency: CurrencyCode,
  provider: string,
): Promise<FxRateResult | null> {
  if (currency === CBU_QUOTE_CURRENCY) {
    return { currency, rate: 1, effectiveDate: date, source: 'base' };
  }
  const exact = await storedRate(date, currency);
  if (exact) return exact;
  if (provider === 'cbu.uz') {
    const fetched = await fetchFromCbuOnce(date, currency);
    if (fetched) return fetched;
  }
  return nearestShared(date, currency);
}

/**
 * Umumiy (so'mdagi) kurslardan hisobot valyutasidagi kurs:
 * `1 currency = (currency/UZS) / (base/UZS) base`.
 * Hisobot valyutasi so'm bo'lsa — bu shunchaki CBU kursining o'zi.
 */
export function crossRate(currencyInUzs: number, baseInUzs: number): number {
  if (!(currencyInUzs > 0) || !(baseInUzs > 0)) throw new RangeError('Valyuta kursi noto‘g‘ri');
  return currencyInUzs / baseInUzs;
}

async function sharedRateInBase(
  date: IsoDate,
  currency: CurrencyCode,
  base: CurrencyCode,
  provider: string,
): Promise<FxRateResult | null> {
  const [own, baseRate] = await Promise.all([
    sharedUzsRate(date, currency, provider),
    sharedUzsRate(date, base, provider),
  ]);
  if (!own || !baseRate) return null;
  if (base === CBU_QUOTE_CURRENCY) return own;
  return {
    currency,
    rate: crossRate(own.rate, baseRate.rate),
    // Ikkala kursning eskirog'i — natija shu sanadan yangi emas.
    effectiveDate: own.effectiveDate < baseRate.effectiveDate ? own.effectiveDate : baseRate.effectiveDate,
    source: own.source === 'base' ? baseRate.source : own.source,
  };
}

/**
 * Hisobot valyutasidagi kurs: `1 currency = rate base`.
 *
 * Qo'lda kiritilgan kurs hisobot valyutasida kiritiladi va ustun turadi.
 * Umumiy (CBU) kurslar so'mga nisbatan bo'lgani uchun hisobot valyutasi
 * so'm bo'lmasa kross-kurs orqali o'giriladi.
 */
export async function getRate(
  organizationId: string,
  date: IsoDate,
  currency: CurrencyCode,
): Promise<FxRateResult> {
  // Hisobot valyutasi va kurs manbasi har bir tashkilotda o'zi sozlanadi.
  const config = await getConfig(organizationId);
  const upper = currency.toUpperCase();
  const base = config.baseCurrency.toUpperCase();

  if (upper === base) {
    return { currency: upper, rate: 1, effectiveDate: date, source: 'base' };
  }
  if (!isIsoDate(date)) throw new AppError('VALIDATION', 'Sana noto‘g‘ri');

  const own = await manualRate(organizationId, date, upper);
  if (own) return own;

  const [shared, manualEarlier] = await Promise.all([
    sharedRateInBase(date, upper, base, config.fxProvider),
    nearestManual(organizationId, date, upper),
  ]);

  // Eng yangi sana tanlanadi; bir xil sanada tashkilotning o'z kursi ustun.
  if (manualEarlier && (!shared || manualEarlier.effectiveDate >= shared.effectiveDate)) return manualEarlier;
  if (shared) return { ...shared, currency: upper };

  throw new AppError('NOT_FOUND', `${upper} uchun kurs topilmadi. Sozlamalardan kursni qo‘lda kiriting.`);
}

export async function setManualRate(
  organizationId: string,
  date: IsoDate,
  currency: CurrencyCode,
  rate: number,
): Promise<FxRateResult> {
  if (!isIsoDate(date)) throw new AppError('VALIDATION', 'Sana noto‘g‘ri');
  if (!Number.isFinite(rate) || rate <= 0) throw new AppError('VALIDATION', 'Kurs musbat son bo‘lishi kerak');
  const upper = String(currency ?? '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) throw new AppError('VALIDATION', 'Valyuta kodi noto‘g‘ri');

  await db
    .insert(fxManualRates)
    .values({ organizationId, date, currency: upper, rate })
    .onConflictDoUpdate({
      target: [fxManualRates.organizationId, fxManualRates.date, fxManualRates.currency],
      set: { rate, updatedAt: new Date() },
    });
  invalidateRates(organizationId);

  return { currency: upper, rate, effectiveDate: date, source: 'manual' };
}

/**
 * Balansni hisobot valyutasiga o'girish uchun joriy kurslar.
 * Kursi topilmagan valyuta ro'yxatga kirmaydi — balans o'z valyutasida ko'rsatiladi.
 */
/**
 * Joriy kurslar keshi (tashkilot + sana + valyutalar). Har bir sahifa va
 * balans so'rovi kursni bazadan bir necha bosqichda qayta o'qirdi; kurs esa
 * kun davomida deyarli o'zgarmaydi. Qo'lda kurs kiritilsa yoki sozlama
 * o'zgarsa kesh shu zahoti tozalanadi (`invalidateRates`).
 */
const RATES_MEMO_MS = 5 * 60_000;
const ratesMemo = new Map<string, { at: number; value: Promise<Record<string, number>> }>();

export function invalidateRates(organizationId?: string): void {
  if (!organizationId) {
    ratesMemo.clear();
    return;
  }
  for (const key of ratesMemo.keys()) if (key.startsWith(`${organizationId}|`)) ratesMemo.delete(key);
}

export function currentRates(
  organizationId: string,
  currencies: readonly CurrencyCode[],
  today: IsoDate,
): Promise<Record<string, number>> {
  const list = Array.from(new Set(currencies.map((c) => c.toUpperCase()))).sort();
  const key = `${organizationId}|${today}|${list.join(',')}`;
  const hit = ratesMemo.get(key);
  if (hit && Date.now() - hit.at < RATES_MEMO_MS) return hit.value;
  if (ratesMemo.size > 500) ratesMemo.clear();
  const value = loadCurrentRates(organizationId, list, today);
  ratesMemo.set(key, { at: Date.now(), value });
  // Xato eslab qolinmaydi — keyingi so'rov qaytadan urinadi.
  value.catch(() => ratesMemo.delete(key));
  return value;
}

async function loadCurrentRates(
  organizationId: string,
  currencies: readonly CurrencyCode[],
  today: IsoDate,
): Promise<Record<string, number>> {
  const config = await getConfig(organizationId);
  const base = config.baseCurrency.toUpperCase();
  const rates: Record<string, number> = { [base]: 1 };

  const unique = Array.from(new Set(currencies.map((currency) => currency.toUpperCase()))).filter(
    (currency) => currency !== base,
  );

  await Promise.all(
    unique.map(async (currency) => {
      try {
        // `getRate` o'zi eng yaqin oldingi sanaga ham qaraydi.
        rates[currency] = (await getRate(organizationId, today, currency)).rate;
      } catch {
        // Kursi topilmagan valyuta ro'yxatga kirmaydi.
      }
    }),
  );

  return rates;
}
