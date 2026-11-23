/**
 * Google orqali kirishning boshlanishi: `state` + PKCE yaratiladi va
 * foydalanuvchi Google'ga yuboriladi.
 */

import { NextResponse } from 'next/server';
import { googleAuthorizationUrl, googleEnabled } from '@/server/auth/oauth';
import { safeRedirectPath } from '@/shared/redirect';
import { GOOGLE_STATE_COOKIE } from '@/server/auth/oauth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  if (!googleEnabled()) {
    return NextResponse.redirect(new URL('/login?error=google-off', request.url));
  }

  const params = new URL(request.url).searchParams;
  // Ochiq yo'naltirishning oldini olamiz: faqat ilova ichidagi manzil.
  const redirectTo = safeRedirectPath(params.get('redirectTo'));

  const url = await googleAuthorizationUrl({
    redirectTo,
    inviteToken: params.get('invite'),
  });
  // `state` shu brauzerga bog'lanadi (login CSRF): hujumchi o'z `state`li
  // havolasini qurbonga ochtirsa, qurbonning brauzerida bu cookie bo'lmaydi.
  const state = new URL(url).searchParams.get('state') ?? '';
  const response = NextResponse.redirect(url);
  response.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth/google',
    maxAge: 10 * 60,
  });
  return response;
}
