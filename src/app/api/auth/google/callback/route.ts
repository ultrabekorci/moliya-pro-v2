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
import { consumeState, exchangeGoogleCode } from '@/server/auth/oauth';
import { completeExternalSignIn } from '@/server/rpc';

export const dynamic = 'force-dynamic';

function fail(request: Request, reason: string): Response {
  return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(reason)}`, request.url));
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;

  if (params.get('error')) return fail(request, 'google-bekor');

  const code = params.get('code');
  const state = params.get('state');
  if (!code || !state) return fail(request, 'google-notoliq');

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
  return NextResponse.redirect(new URL(target, request.url));
}
