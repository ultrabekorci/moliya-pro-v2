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
/** Katta fayl importi bir necha soniya olishi mumkin. */
export const maxDuration = 60;

/** Oddiy chaqiruv uchun chegara — hech bir metodga bunchasi kerak emas. */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Fayl yuklaydigan metodlar uchun kengroq chegara.
 *
 * Vercel funksiyasining o'z chegarasi 4.5 MB, shuning uchun undan pastda
 * turamiz. Fayl base64 ko'rinishida kelgani uchun bu ~3 MB lik faylga to'g'ri
 * keladi.
 */
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const UPLOAD_METHODS = new Set(['import.preview', 'import.apply']);

const tooLarge = (limit: number): NextResponse =>
  NextResponse.json(
    {
      ok: false,
      error: {
        code: 'VALIDATION',
        message: `So‘rov hajmi juda katta (${Math.round(limit / 1024)} KB dan oshmasin)`,
      },
    },
    { status: 413 },
  );

export async function POST(request: NextRequest): Promise<NextResponse> {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  // Qattiq chegaradan oshgani umuman o'qilmaydi.
  if (contentLength > MAX_UPLOAD_BYTES) return tooLarge(MAX_UPLOAD_BYTES);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: 'VALIDATION', message: 'So‘rovni o‘qib bo‘lmadi' } },
      { status: 400 },
    );
  }

  // Kengroq chegara faqat fayl yuklaydigan metodlarga. Bayroq klientdan emas,
  // so'rovning O'ZIDAN olinadi — shuning uchun uni soxtalashtirib bo'lmaydi.
  const method = typeof body === 'object' && body !== null ? (body as { method?: unknown }).method : undefined;
  const limit = typeof method === 'string' && UPLOAD_METHODS.has(method) ? MAX_UPLOAD_BYTES : MAX_BODY_BYTES;
  if (contentLength > limit) return tooLarge(limit);

  const response = await dispatch(body, request.headers.get('user-agent') ?? undefined);

  // Har doim 200 — xato ma'lumoti javob tanasida (`ok: false`).
  // Klient uchun yagona ishlov berish yo'li bo'ladi.
  return NextResponse.json(response, {
    headers: { 'cache-control': 'no-store' },
  });
}
