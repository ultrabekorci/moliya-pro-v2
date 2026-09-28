/**
 * Telegram bot orqali kirish — widget yonidagi ikkinchi yo'l.
 *
 * Rasmiy Login Widget (oauth.telegram.org) odamdan telefon raqamini so'raydi
 * va tasdiq xabarini Telegramning o'zi yuboradi. O'sha xabar yetib bormasa —
 * noto'g'ri mamlakat kodi tanlansa, yangi botga cheklov qo'yilgan bo'lsa —
 * kirish boshi berk ko'chaga kiradi, sababi esa na brauzerda, na server
 * jurnalida ko'rinadi.
 *
 * Bu yerdagi yo'l teskari: sayt qisqa umrli havola beradi, odam botni O'ZI
 * ochadi va tasdiqlaydi. Ya'ni «xabar kelmadi» degan holat yo'q, va bu yo'l
 * har qanday domenda — preview manzilida ham, `localhost` da ham — ishlaydi,
 * chunki Telegramning domen ro'yxatiga bog'liq emas.
 *
 * Uch qatlamli himoya:
 *  1. `linkCode` — havoladagi qiymat, faqat Telegramga ketadi;
 *  2. `pollKey`  — faqat brauzerda qoladi, havolaga tushmaydi;
 *  3. `confirmCode` — to'rt raqam, brauzerda ham botdagi xabarda ham
 *     ko'rinadi. Birov begonaga havola yuborib uning nomidan sessiya ochib
 *     olmoqchi bo'lsa — kod mos kelmaydi va odam payqaydi.
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { db } from '@/db';
import { telegramLogins } from '@/db/schema';
import { AppError } from '@/shared/api';
import type { ExternalProfile } from './oauth';
import { telegramBotToken, telegramBotUsername } from './oauth';
import { miniAppEnabled, miniAppUrl } from './telegram-webapp';
import { appUrl } from './mailer';

/** Havola necha vaqt yashaydi. */
const LIFETIME_MS = 10 * 60_000;

function token(): string {
  const value = telegramBotToken();
  if (!value) throw new AppError('VALIDATION', 'Telegram orqali kirish sozlanmagan');
  return value;
}

interface BotResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

/** Bot API chaqiruvi. Xato tashlamaydi — javobni qaytaradi, chaqiruvchi qaror qiladi. */
async function callBot<T>(method: string, body: Record<string, unknown> = {}): Promise<BotResponse<T>> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    return (await response.json()) as BotResponse<T>;
  } catch (error) {
    console.error(`Telegram ${method}:`, error);
    return { ok: false, description: String(error) };
  }
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

/**
 * Webhook uchun maxfiy so'z. Alohida env kerak emas: u bot tokenidan
 * keltirib chiqariladi, ya'ni tokenni bilmagan odam uni topa olmaydi.
 */
export function webhookSecret(): string {
  return createHash('sha256').update(`${token()}|webhook`).digest('hex');
}

/**
 * Telegram yuborgan sarlavhani tekshiradi (vaqt bo'yicha teng solishtirish).
 *
 * Ikkinchi variant — o'tish davri uchun: token endi tozalangan holda
 * ishlatiladi, ro'yxatdan o'tgan webhook esa eski (tozalanmagan) qiymatdan
 * kelib chiqqan maxfiy so'z bilan qolgan bo'lishi mumkin. Token bo'sh
 * joysiz bo'lsa ikkalasi bir xil, ya'ni odatdagi holatda hech narsa
 * o'zgarmaydi.
 */
export function webhookSecretMatches(given: string | null): boolean {
  if (!given) return false;

  const b = Buffer.from(given);
  const candidates = [webhookSecret()];

  const raw = process.env.TELEGRAM_BOT_TOKEN;
  if (raw && raw !== raw.trim()) {
    candidates.push(createHash('sha256').update(`${raw}|webhook`).digest('hex'));
  }

  return candidates.some((candidate) => {
    const a = Buffer.from(candidate);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/**
 * Webhook manzili.
 *
 * `APP_URL` berilgan bo'lsa — doim o'sha. Bu ataylab: preview joylashtiruvi
 * ishga tushsa ham productiondagi webhook'ni o'ziga tortib ketmaydi. Holat
 * bazada turgani uchun preview'dagi kirish shundayam ishlayveradi.
 */
async function desiredWebhookUrl(): Promise<string> {
  return `${await appUrl()}/api/telegram/webhook`;
}

let registeredUrl: string | null = null;
let checkedAt = 0;

/**
 * Webhook ro'yxatdan o'tganiga ishonch hosil qiladi.
 *
 * Qo'lda `setWebhook` chaqirish shart emas — birinchi kirish urinishida
 * o'zi sozlanadi va joylashtiruv manzili o'zgarsa o'zi yangilanadi.
 */
export async function ensureWebhook(): Promise<void> {
  const url = await desiredWebhookUrl();
  if (registeredUrl === url && Date.now() - checkedAt < 5 * 60_000) return;

  const info = await callBot<{ url?: string }>('getWebhookInfo');
  if (info.ok && info.result?.url === url) {
    registeredUrl = url;
    checkedAt = Date.now();
    return;
  }

  const set = await callBot('setWebhook', {
    url,
    secret_token: webhookSecret(),
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  });
  if (!set.ok) {
    console.error('Telegram setWebhook:', set.description);
    return;
  }
  registeredUrl = url;
  checkedAt = Date.now();
}

// ---------------------------------------------------------------------------
// Mini ilova tugmasi
// ---------------------------------------------------------------------------

let menuUrl: string | null = null;
let menuCheckedAt = 0;

/**
 * Botning pastki chap burchagidagi menyu tugmasini ilovaga bog'laydi.
 *
 * Shundan keyin odam botni ochsa, klaviatura yonida «Ilovani ochish» turadi —
 * BotFather'da qo'lda hech narsa sozlash shart emas. Manzil o'zgarsa (yangi
 * domen) tugma o'zi yangilanadi.
 */
export async function ensureMenuButton(): Promise<void> {
  if (!miniAppEnabled()) return;

  const url = await miniAppUrl();
  if (menuUrl === url && Date.now() - menuCheckedAt < 5 * 60_000) return;

  const set = await callBot('setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'Ilovani ochish', web_app: { url } },
  });
  if (!set.ok) {
    console.error('Telegram setChatMenuButton:', set.description);
    return;
  }
  menuUrl = url;
  menuCheckedAt = Date.now();
}

/** Bot bilan bog'liq hamma sozlama: webhook + mini ilova tugmasi. */
export async function ensureBotSetup(): Promise<void> {
  await ensureWebhook();
  await ensureMenuButton();
}

/**
 * Token va bot nomi bitta botga tegishlimi.
 *
 * Bu jimgina buziladigan sozlama: widget bot NOMI bilan ishlaydi, imzo esa
 * TOKEN bilan tekshiriladi. Ikkisi turli botniki bo'lsa odam Telegramda
 * hammasini to'g'ri qiladi, keyin sayt «imzo tasdiqlanmadi» deydi va sabab
 * hech qayerda ko'rinmaydi. Shuning uchun bir marta so'rab, jurnalga
 * tushunarli qilib yozamiz.
 */
let identityChecked = false;

export async function checkBotIdentity(): Promise<void> {
  if (identityChecked) return;
  identityChecked = true;

  const configured = telegramBotUsername();
  if (!configured) return;

  const me = await callBot<{ username?: string }>('getMe');
  if (!me.ok) {
    console.error(`Telegram getMe: ${me.description ?? 'javob yo‘q'} — TELEGRAM_BOT_TOKEN to‘g‘rimi?`);
    identityChecked = false;
    return;
  }
  if (me.result?.username && me.result.username.toLowerCase() !== configured.toLowerCase()) {
    console.error(
      `Telegram sozlamasi mos emas: TELEGRAM_BOT_TOKEN «${me.result.username}» botniki, ` +
        `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME esa «${configured}». Widget orqali kirish ishlamaydi.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Kirish urinishi
// ---------------------------------------------------------------------------

export interface StartedLogin {
  /** `t.me` havolasi — brauzer shuni ochadi. */
  url: string;
  linkCode: string;
  pollKey: string;
  /** Botdagi xabarda ham shu turadi. */
  confirmCode: string;
}

export async function startLogin(inviteToken: string | null): Promise<StartedLogin> {
  const username = telegramBotUsername();
  if (!username) throw new AppError('VALIDATION', 'Telegram orqali kirish sozlanmagan');

  await ensureBotSetup();
  await db.delete(telegramLogins).where(lt(telegramLogins.expiresAt, new Date()));

  // `/start` yuki faqat A-Z a-z 0-9 _ - belgilarini ko'taradi — base64url aynan shunday.
  const linkCode = randomBytes(16).toString('base64url');
  const pollKey = randomBytes(24).toString('base64url');
  const confirmCode = String(randomInt(0, 10_000)).padStart(4, '0');

  await db.insert(telegramLogins).values({
    linkCode,
    pollKey,
    confirmCode,
    inviteToken,
    expiresAt: new Date(Date.now() + LIFETIME_MS),
  });

  return { url: `https://t.me/${username}?start=${linkCode}`, linkCode, pollKey, confirmCode };
}

export type ClaimResult =
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'ok'; profile: ExternalProfile; inviteToken: string | null };

/**
 * Brauzer holatni shu yerda so'raydi.
 *
 * Tasdiqlangan bo'lsa qator DARHOL o'chiriladi — bitta havola bir martalik.
 */
export async function claimLogin(linkCode: unknown, pollKey: unknown): Promise<ClaimResult> {
  if (typeof linkCode !== 'string' || typeof pollKey !== 'string' || pollKey.length < 16) {
    return { status: 'expired' };
  }

  const rows = await db.select().from(telegramLogins).where(eq(telegramLogins.linkCode, linkCode)).limit(1);
  const row = rows[0];
  if (!row || row.pollKey !== pollKey) return { status: 'expired' };

  if (row.expiresAt.getTime() < Date.now()) {
    await db.delete(telegramLogins).where(eq(telegramLogins.linkCode, linkCode));
    return { status: 'expired' };
  }
  if (!row.confirmedAt || !row.telegramId) return { status: 'pending' };

  await db.delete(telegramLogins).where(eq(telegramLogins.linkCode, linkCode));
  return {
    status: 'ok',
    inviteToken: row.inviteToken,
    profile: {
      provider: 'telegram',
      providerAccountId: row.telegramId,
      // Telegram email bermaydi.
      email: null,
      emailVerified: false,
      displayName: row.displayName || `Telegram ${row.telegramId}`,
      avatarUrl: row.photoUrl,
    },
  };
}

// ---------------------------------------------------------------------------
// Botdan keladigan yangilanishlar
// ---------------------------------------------------------------------------

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TelegramUpdate {
  message?: {
    chat?: { id: number };
    from?: TelegramUser;
    text?: string;
  };
  callback_query?: {
    id: string;
    from?: TelegramUser;
    data?: string;
    message?: { chat?: { id: number }; message_id?: number };
  };
}

function fullName(user: TelegramUser): string {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return name || user.username || `Telegram ${user.id}`;
}

/** `/start ABC` dan yukni ajratadi. Yuk bo'lmasa `null`. */
export function startPayload(text: string): string | null {
  const match = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text.trim());
  if (!match) return null;
  return match[1] ?? null;
}

async function avatarUrl(userId: number): Promise<string | null> {
  const photos = await callBot<{ total_count: number; photos: { file_id: string }[][] }>('getUserProfilePhotos', {
    user_id: userId,
    limit: 1,
  });
  const fileId = photos.result?.photos?.[0]?.[0]?.file_id;
  if (!fileId) return null;

  const file = await callBot<{ file_path?: string }>('getFile', { file_id: fileId });
  const path = file.result?.file_path;
  return path ? `https://api.telegram.org/file/bot${token()}/${path}` : null;
}

/**
 * Telegramdan kelgan bitta yangilanishni qayta ishlaydi.
 *
 * Hech qachon xato tashlamaydi: Telegram 200 dan boshqa javobni muvaffaqiyatsiz
 * deb biladi va yangilanishni qayta-qayta yuboraveradi.
 */
export async function handleUpdate(update: TelegramUpdate): Promise<void> {
  try {
    if (update.message) await onMessage(update.message);
    if (update.callback_query) await onCallback(update.callback_query);
  } catch (error) {
    console.error('Telegram update:', error);
  }
}

async function onMessage(message: NonNullable<TelegramUpdate['message']>): Promise<void> {
  const chatId = message.chat?.id;
  if (!chatId || !message.from || !message.text) return;

  const payload = startPayload(message.text);
  if (payload === null) {
    // Mini ilova yoqilgan bo'lsa — ilovani shu yerdan ochish taklif qilinadi:
    // Telegram ichida kirish uchun hech qanday parol yoki Google kerak emas,
    // bot odamni Telegram ID orqali taniydi.
    await callBot('sendMessage', {
      chat_id: chatId,
      text: miniAppEnabled()
        ? 'Bu Moliya-Pro boti. Ilovani shu yerda oching — kirish avtomatik, hisobingiz Telegram hisobingizga bog‘lanadi.'
        : 'Bu Moliya-Pro boti. Kirish uchun saytdagi «Telegram bilan kirish» tugmasini bosing.',
      ...(miniAppEnabled()
        ? {
            reply_markup: {
              inline_keyboard: [[{ text: '📊 Ilovani ochish', web_app: { url: await miniAppUrl() } }]],
            },
          }
        : {}),
    });
    return;
  }

  const rows = await db
    .select()
    .from(telegramLogins)
    .where(and(eq(telegramLogins.linkCode, payload), isNull(telegramLogins.confirmedAt)))
    .limit(1);
  const row = rows[0];

  if (!row || row.expiresAt.getTime() < Date.now()) {
    // Yuk kirish kodi bo'lmasligi ham mumkin — masalan taklif havolasi
    // (`t.me/bot?start=<taklif>`). Uni ilovaga o'tkazib yuboramiz: yaroqli
    // bo'lsa odam to'g'ri tashkilotga qo'shiladi, bo'lmasa e'tiborsiz qoladi.
    await callBot('sendMessage', {
      chat_id: chatId,
      text: miniAppEnabled()
        ? 'Kirish havolasi eskirgan. Ilovani shu yerdan oching — Telegram hisobingiz orqali o‘zi kiradi.'
        : 'Havolaning muddati o‘tibdi. Saytda «Telegram bilan kirish» ni qaytadan bosing.',
      ...(miniAppEnabled()
        ? {
            reply_markup: {
              inline_keyboard: [[{ text: '📊 Ilovani ochish', web_app: { url: await miniAppUrl(payload) } }]],
            },
          }
        : {}),
    });
    return;
  }

  await callBot('sendMessage', {
    chat_id: chatId,
    text:
      'Moliya-Pro saytiga kirish so‘ralyapti.\n\n' +
      `Brauzerda ko‘rinayotgan kod: ${row.confirmCode}\n\n` +
      'Kod bir xil bo‘lsa tasdiqlang. Boshqacha bo‘lsa yoki bu siz bo‘lmasangiz — bekor qiling.',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '✅ Ha, bu men', callback_data: `ok:${row.linkCode}` },
          { text: '✋ Men emas', callback_data: `no:${row.linkCode}` },
        ],
      ],
    },
  });
}

async function onCallback(query: NonNullable<TelegramUpdate['callback_query']>): Promise<void> {
  const data = query.data ?? '';
  const separator = data.indexOf(':');
  const action = separator === -1 ? '' : data.slice(0, separator);
  const linkCode = separator === -1 ? '' : data.slice(separator + 1);

  const finish = async (text: string): Promise<void> => {
    await callBot('answerCallbackQuery', { callback_query_id: query.id });
    const chatId = query.message?.chat?.id;
    const messageId = query.message?.message_id;
    if (chatId && messageId) {
      await callBot('editMessageText', { chat_id: chatId, message_id: messageId, text });
    }
  };

  if (!query.from || (action !== 'ok' && action !== 'no')) {
    await callBot('answerCallbackQuery', { callback_query_id: query.id });
    return;
  }

  if (action === 'no') {
    await db.delete(telegramLogins).where(eq(telegramLogins.linkCode, linkCode));
    await finish('Bekor qilindi. Hech qanday kirish amalga oshmadi.');
    return;
  }

  const photoUrl = await avatarUrl(query.from.id);
  const updated = await db
    .update(telegramLogins)
    .set({
      telegramId: String(query.from.id),
      displayName: fullName(query.from),
      photoUrl,
      confirmedAt: new Date(),
    })
    .where(and(eq(telegramLogins.linkCode, linkCode), isNull(telegramLogins.confirmedAt)))
    .returning({ linkCode: telegramLogins.linkCode });

  await finish(
    updated.length > 0
      ? '✅ Tasdiqlandi. Brauzerga qayting — sahifa o‘zi ochiladi.'
      : 'Havolaning muddati o‘tibdi. Saytda qaytadan urinib ko‘ring.',
  );
}
