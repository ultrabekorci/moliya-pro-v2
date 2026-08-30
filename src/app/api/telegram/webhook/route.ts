/**
 * Telegram botining webhook manzili.
 *
 * Telegram bu yerga har bir yangilanishni yuboradi. Manzil ochiq bo'lgani
 * uchun har bir so'rov `X-Telegram-Bot-Api-Secret-Token` sarlavhasi bilan
 * tekshiriladi — u bot tokenidan keltirib chiqarilgan, ya'ni tokensiz
 * soxta yangilanish yuborib bo'lmaydi.
 *
 * Javob HAR DOIM 200: Telegram boshqa javobni muvaffaqiyatsiz deb biladi va
 * bitta yangilanishni qayta-qayta yuboraveradi.
 */

import { NextResponse } from 'next/server';
import { telegramEnabled } from '@/server/auth/oauth';
import { handleUpdate, webhookSecretMatches } from '@/server/auth/telegram-bot';
import type { TelegramUpdate } from '@/server/auth/telegram-bot';

export const dynamic = 'force-dynamic';

const OK = (): Response => NextResponse.json({ ok: true });

export async function POST(request: Request): Promise<Response> {
  if (!telegramEnabled()) return OK();
  if (!webhookSecretMatches(request.headers.get('x-telegram-bot-api-secret-token'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const update = (await request.json().catch(() => null)) as TelegramUpdate | null;
  if (update) await handleUpdate(update);
  return OK();
}
