/**
 * Telegram Mini App — ilova Telegram ICHIDA ochilganda kirish.
 *
 * Telegram mini ilovani ochganda sahifaga `initData` beradi: foydalanuvchi
 * haqidagi ma'lumot (id, ism, avatar) va uning ustidan bot tokeni bilan
 * qo'yilgan imzo. Ya'ni odamdan hech narsa so'ralmaydi — bot uni TELEGRAM ID
 * orqali taniydi, sayt esa imzoni tekshirib ishonch hosil qiladi.
 *
 * Bu Telegram ichida Google/parol bilan kirishning o'rnini bosadi: mini
 * ilovaning ichki brauzerida Google oynasi ko'pincha umuman ochilmaydi.
 *
 * Imzo qoidasi (rasmiy hujjat, «Validating data received via the Mini App»):
 *   secret_key       = HMAC_SHA256(key: "WebAppData", data: bot_token)
 *   data_check_string = `hash` va `signature` dan boshqa barcha maydonlar
 *                       `kalit=qiymat` ko'rinishida, alifbo tartibida, `\n` bilan
 *   hash             = HMAC_SHA256(key: secret_key, data: data_check_string)
 *
 * E'tibor bering: bu Login Widget'nikidan BOSHQACHA — u yerda kalit
 * `SHA256(bot_token)` edi (widget yo'li olib tashlangan).
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from '@/shared/api';
import type { ExternalProfile } from './oauth';
import { telegramBotToken, telegramEnabled } from './oauth';
import { appUrl } from './mailer';

/**
 * `initData` qancha vaqt yaroqli. Telegram uni ilova ochilganda bir marta
 * beradi va yangilamaydi, shuning uchun muddat uzun — lekin cheksiz emas:
 * qo'lga tushgan `initData` abadiy kalitga aylanmasligi kerak.
 */
const MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * Mini ilova yoqilganmi.
 *
 * Telegram sozlangan bo'lsa o'zi yoqiladi — alohida kalit kerak emas.
 * `TELEGRAM_MINI_APP=0` bilan uni ataylab o'chirib qo'yish mumkin (o'shanda
 * sayt Telegram oynasiga umuman joylashmaydi — `next.config.ts` ga qarang).
 */
export function miniAppEnabled(): boolean {
  return telegramEnabled() && process.env.TELEGRAM_MINI_APP !== '0';
}

/**
 * Mini ilova ochiladigan manzil.
 *
 * `?tgapp=1` — Telegramdan kelganini serverda ham bilish uchun (Telegram
 * o'z ma'lumotini manzilning `#` qismida beradi, u esa serverga yetib
 * kelmaydi).
 */
export async function miniAppUrl(startParam?: string | null): Promise<string> {
  const base = `${await appUrl()}/?tgapp=1`;
  return startParam ? `${base}&start=${encodeURIComponent(startParam)}` : base;
}

interface InitDataUser {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

export interface InitDataResult {
  profile: ExternalProfile;
  /** `t.me/bot/app?startapp=…` orqali kelgan qiymat — bizda taklif tokeni. */
  startParam: string | null;
}

/** Tokenning `:` gacha bo'lgan qismi — botning Telegramdagi id si (maxfiy emas). */
function botId(token: string): string {
  return token.split(':')[0] ?? '?';
}

const PRIMARY_VARIANT = 'signature chiqarilgan, qiymatlar ochilgan';

/**
 * Tekshiruv qatorining bir necha ko'rinishi.
 *
 * Qoida bitta bo'lishi kerak edi, lekin amalda ikkita nozik joy bor:
 *
 *  1. `signature` (Bot API 8.0 da qo'shilgan, uchinchi tomon uchun mo'ljallangan
 *     alohida imzo) qatorga kiradimi yoki yo'qmi — mijozlarning turli
 *     versiyalari turlicha yuboradi;
 *  2. qiymatlar foizli kodlash OCHILGAN holda olinadimi yoki qanday kelgan
 *     bo'lsa shundayligicha — `+` belgisi shu ikkisini ajratib yuboradi
 *     (`URLSearchParams` uni bo'sh joyga aylantiradi).
 *
 * Har bir ko'rinish — o'sha maydonlar ustidan, o'sha bot tokeni bilan
 * hisoblangan MAC. Ya'ni ularning birortasini qabul qilish himoyani
 * bo'shatmaydi: tokensiz hech qaysisini yasab bo'lmaydi. Qaysi biri mos
 * kelgani jurnalga yoziladi.
 */
function checkStrings(raw: string, params: URLSearchParams): { name: string; checkString: string }[] {
  const decoded: [string, string][] = [...params.entries()];

  // Kelgan ko'rinish: `key=value` juftlari, qiymat ochilmagan holda.
  const asSent: [string, string][] = raw.split('&').map((pair) => {
    const at = pair.indexOf('=');
    return at === -1 ? [pair, ''] : [pair.slice(0, at), pair.slice(at + 1)];
  });

  const build = (pairs: [string, string][], skipSignature: boolean): string =>
    pairs
      .filter(([key]) => key !== 'hash' && (skipSignature ? key !== 'signature' : true))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

  const variants = [
    { name: PRIMARY_VARIANT, checkString: build(decoded, true) },
    { name: 'signature qo‘shilgan, qiymatlar ochilgan', checkString: build(decoded, false) },
    { name: 'signature chiqarilgan, qiymatlar kelgan holicha', checkString: build(asSent, true) },
    { name: 'signature qo‘shilgan, qiymatlar kelgan holicha', checkString: build(asSent, false) },
  ];

  // Ko'p hollarda hammasi bir xil chiqadi (`signature` yo'q, `%` belgisi yo'q).
  return variants.filter(
    (variant, index) => variants.findIndex((other) => other.checkString === variant.checkString) === index,
  );
}

/**
 * `initData` imzosini tekshiradi va profilni qaytaradi.
 *
 * Imzo mos kelmasa yoki muddati o'tgan bo'lsa — istisno. Ya'ni klient
 * yuborgan `initData` ga hech qanday ishonch bildirilmaydi: undagi Telegram ID
 * faqat imzo tasdiqlangandan keyin hisobga olinadi.
 */
export function verifyInitData(raw: unknown): InitDataResult {
  const botToken = telegramBotToken();
  if (!botToken) throw new AppError('VALIDATION', 'Telegram orqali kirish sozlanmagan', 'sozlama');

  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new AppError('UNAUTHENTICATED', 'Telegram ma’lumoti bo‘sh', 'notoliq');
  }

  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash) throw new AppError('UNAUTHENTICATED', 'Telegram javobi to‘liq emas', 'notoliq');

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const given = Buffer.from(hash, 'hex');

  const matched = checkStrings(raw, params).find(({ checkString }) => {
    const expected = Buffer.from(createHmac('sha256', secret).update(checkString).digest('hex'), 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given);
  });

  if (!matched) {
    // Bu yerga yetib kelgan bo'lsa sabab deyarli har doim sozlamada:
    // `TELEGRAM_BOT_TOKEN` boshqa botniki. Jurnalga sabab qidirish uchun
    // kerak bo'ladigan hamma narsa yoziladi — tokenning O'ZIDAN va
    // foydalanuvchi ma'lumotidan boshqa.
    console.error(
      `Telegram initData imzosi mos kelmadi. Maydonlar: ${[...params.keys()].sort().join(', ')}; ` +
        `bot #${botId(botToken)}; token barmoq izi ` +
        `${createHash('sha256').update(botToken).digest('hex').slice(0, 8)} (uzunligi ${botToken.length}); ` +
        `kelgan hash ${hash.slice(0, 8)}…`,
    );
    // Xabarga texnik ma'lumot ham qo'shiladi: bu xato faqat sozlama noto'g'ri
    // bo'lganda chiqadi va uni ekrandan o'qiy olmasa, sababini topish
    // jurnalga kira olmaydigan odam uchun deyarli imkonsiz.
    throw new AppError(
      'UNAUTHENTICATED',
      `Telegram imzosi tasdiqlanmadi (bot #${botId(botToken)}, maydonlar: ${[...params.keys()].sort().join(', ')})`,
      'imzo',
    );
  }

  if (matched.name !== PRIMARY_VARIANT) {
    console.warn(`Telegram initData imzosi «${matched.name}» qoidasi bo‘yicha tasdiqlandi.`);
  }

  const authDate = Number(params.get('auth_date') ?? 0);
  if (!Number.isFinite(authDate) || authDate <= 0 || Date.now() / 1000 - authDate > MAX_AGE_SECONDS) {
    throw new AppError('UNAUTHENTICATED', 'Telegram ma’lumoti eskirdi, ilovani qaytadan oching', 'muddat');
  }

  let user: InitDataUser;
  try {
    user = JSON.parse(params.get('user') ?? '{}') as InitDataUser;
  } catch {
    throw new AppError('UNAUTHENTICATED', 'Telegram javobi tushunarsiz', 'notoliq');
  }

  // Kanal/guruh nomidan ochilganda `user` bo'lmaydi — bunda kirish yo'q.
  if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw new AppError('UNAUTHENTICATED', 'Telegram javobida foydalanuvchi yo‘q', 'notoliq');
  }

  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  const startParam = params.get('start_param');

  return {
    startParam: startParam && startParam !== '' ? startParam : null,
    profile: {
      provider: 'telegram',
      providerAccountId: String(user.id),
      // Telegram email bermaydi.
      email: null,
      emailVerified: false,
      displayName: name || user.username || `Telegram ${user.id}`,
      avatarUrl: user.photo_url ?? null,
    },
  };
}
