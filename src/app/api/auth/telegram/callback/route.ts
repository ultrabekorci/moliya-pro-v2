/**
 * Telegram Login Widget qaytaradigan manzil.
 *
 * Widget foydalanuvchi ma'lumotlarini so'rov parametrlarida yuboradi va
 * ularni bot tokeni bilan imzolaydi. Imzo `verifyTelegramPayload` da
 * tekshiriladi — imzosiz yoki eski (24 soatdan oshgan) javob rad etiladi.
 */

import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { AppError } from '@/shared/api';
import { telegramEnabled, verifyTelegramPayload } from '@/server/auth/oauth';
import type { TelegramPayload } from '@/server/auth/oauth';
import { completeExternalSignIn } from '@/server/rpc';

export const dynamic = 'force-dynamic';

const FIELDS = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date', 'hash'] as const;

function fail(request: Request, reason: string): Response {
  return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(reason)}`, request.url));
}

export async function GET(request: Request): Promise<Response> {
  if (!telegramEnabled()) return fail(request, 'telegram-off');

  const params = new URL(request.url).searchParams;
  const payload: TelegramPayload = {};
  for (const field of FIELDS) {
    const value = params.get(field);
    if (value !== null) payload[field] = value;
  }

  try {
    const profile = verifyTelegramPayload(payload);
    const list = await headers();
    await completeExternalSignIn(profile, {
      inviteToken: params.get('invite'),
      userAgent: list.get('user-agent') ?? undefined,
    });
  } catch (error) {
    if (!(error instanceof AppError)) {
      console.error('Telegram callback:', error);
      return fail(request, 'telegram-xato');
    }
    // Sababni yo'qotmaymiz: sozlama xatosi bilan oddiy eskirishni ajratib
    // ko'rsatmasak, nimani tuzatish kerakligi umuman bilinmaydi.
    if (error.field === 'imzo') console.error('Telegram imzosi mos kelmadi — TELEGRAM_BOT_TOKEN boshqa botnikimi?');
    return fail(request, `telegram-${error.field ?? 'xato'}`);
  }

  const redirectTo = params.get('redirectTo');
  const target = redirectTo && /^\/(?!\/)/.test(redirectTo) ? redirectTo : '/dashboard';
  return NextResponse.redirect(new URL(target, request.url));
}
