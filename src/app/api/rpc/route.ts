/**
 * Yagona API endpoint: `POST /api/rpc`.
 *
 * Barcha operatsiyalar shu yerdan o'tadi, ruxsat tekshiruvi esa
 * `src/server/rpc.ts` dagi markazlashgan jadvalda.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { dispatch } from '@/server/rpc';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { ok: false, error: { code: 'VALIDATION', message: 'So‘rov hajmi juda katta' } },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: 'VALIDATION', message: 'So‘rovni o‘qib bo‘lmadi' } },
      { status: 400 },
    );
  }

  const response = await dispatch(body, request.headers.get('user-agent') ?? undefined);

  // Har doim 200 — xato ma'lumoti javob tanasida (`ok: false`).
  // Klient uchun yagona ishlov berish yo'li bo'ladi.
  return NextResponse.json(response, {
    headers: { 'cache-control': 'no-store' },
  });
}
