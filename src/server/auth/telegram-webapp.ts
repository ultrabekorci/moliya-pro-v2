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
 * `SHA256(bot_token)` edi (`verifyTelegramPayload`).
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

  // `signature` — uchinchi tomon uchun mo'ljallangan alohida imzo; u
  // rasmiy qoida bo'yicha tekshiruv qatoriga KIRMAYDI.
  const checkString = [...params.entries()]
    .filter(([key]) => key !== 'hash' && key !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(checkString).digest('hex');

  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    // Deyarli har doim sozlama xatosi: `TELEGRAM_BOT_TOKEN` boshqa botniki.
    // Ekranda buni ko'rsatib bo'lmaydi, shuning uchun jurnalga sabab qidirish
    // uchun kerak bo'ladigan hamma narsa yoziladi — tokenning O'ZIDAN va
    // foydalanuvchi ma'lumotidan boshqa.
    console.error(
      'Telegram initData imzosi mos kelmadi. Maydonlar: ' +
        [...params.keys()].sort().join(', ') +
        `; TELEGRAM_BOT_TOKEN barmoq izi: ${createHash('sha256').update(botToken).digest('hex').slice(0, 8)}` +
        ` (uzunligi ${botToken.length}). Sabab odatda: token boshqa botniki.`,
    );
    throw new AppError('UNAUTHENTICATED', 'Telegram imzosi tasdiqlanmadi', 'imzo');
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
