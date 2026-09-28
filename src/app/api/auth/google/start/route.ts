/**
 * Google orqali kirishning boshlanishi: `state` + PKCE yaratiladi va
 * foydalanuvchi Google'ga yuboriladi.
 */

import { NextResponse } from 'next/server';
import { googleAuthorizationUrl, googleEnabled } from '@/server/auth/oauth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  if (!googleEnabled()) {
    return NextResponse.redirect(new URL('/login?error=google-off', request.url));
  }

  const params = new URL(request.url).searchParams;
  // Ochiq yo'naltirishning oldini olamiz: faqat ilova ichidagi manzil.
  const rawRedirect = params.get('redirectTo');
  const redirectTo = rawRedirect && /^\/(?!\/)/.test(rawRedirect) ? rawRedirect : null;

  const url = await googleAuthorizationUrl({
    redirectTo,
    inviteToken: params.get('invite'),
  });
  return NextResponse.redirect(url);
}
