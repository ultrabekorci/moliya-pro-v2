/**
 * Google qaytargan kodni almashtiradi va sessiya ochadi.
 *
 * `state` bazadan bir marta o'qiladi (CSRF), `code_verifier` esa o'sha
 * yozuvdan olinadi (PKCE) — ya'ni kod ushlab qolinsa ham ishlamaydi.
 */

import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { AppError } from '@/shared/api';
import { safeRedirectPath } from '@/shared/redirect';
import { timingSafeEqual } from 'node:crypto';
import { GOOGLE_STATE_COOKIE, consumeState, exchangeGoogleCode } from '@/server/auth/oauth';
import { completeExternalSignIn } from '@/server/rpc';

export const dynamic = 'force-dynamic';

function clearStateCookie(response: NextResponse): NextResponse {
  response.cookies.set(GOOGLE_STATE_COOKIE, '', { path: '/api/auth/google', maxAge: 0 });
  return response;
}

function fail(request: Request, reason: string): Response {
  return clearStateCookie(NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(reason)}`, request.url)));
}

/** `state` shu brauzerda boshlangan kirishnikimi (cookie bilan solishtiriladi). */
function stateMatchesCookie(request: Request, state: string): boolean {
  const header = request.headers.get('cookie') ?? '';
  const pair = header
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${GOOGLE_STATE_COOKIE}=`));
  const cookie = pair ? decodeURIComponent(pair.slice(GOOGLE_STATE_COOKIE.length + 1)) : '';
  const a = Buffer.from(cookie);
  const b = Buffer.from(state);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;

  if (params.get('error')) return fail(request, 'google-bekor');

  const code = params.get('code');
  const state = params.get('state');
  if (!code || !state) return fail(request, 'google-notoliq');
  // Login CSRF: boshqa brauzerda boshlangan kirish bu yerda yakunlanmaydi.
  if (!stateMatchesCookie(request, state)) return fail(request, 'google-eskirgan');

  const saved = await consumeState('google', state);
  if (!saved) return fail(request, 'google-eskirgan');

  try {
    const profile = await exchangeGoogleCode(code, saved.codeVerifier);
    const list = await headers();
    await completeExternalSignIn(profile, {
      inviteToken: saved.inviteToken,
      userAgent: list.get('user-agent') ?? undefined,
    });
  } catch (error) {
    if (!(error instanceof AppError)) console.error('Google callback:', error);
    return fail(request, 'google-xato');
  }

  const target = safeRedirectPath(saved.redirectTo) ?? '/dashboard';
  return clearStateCookie(NextResponse.redirect(new URL(target, request.url)));
}
