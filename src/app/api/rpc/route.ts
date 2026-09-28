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

const reject = (status: number, message: string): NextResponse =>
  NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message } }, { status });

/**
 * Boshqa saytdan yuborilgan so'rovni (CSRF) to'xtatadi.
 *
 * Mini ilova sessiyasi `SameSite=None` bilan yashaydi, ya'ni cookie o'zi
 * himoya qilmaydi. Ikki qatlam:
 *  1. `Content-Type: application/json` majburiy — HTML forma bunday so'rov
 *     yubora olmaydi, `fetch` esa CORS oldindan-so'rovisiz yubora olmaydi
 *     (biz unga ruxsat bermaymiz);
 *  2. brauzer `Sec-Fetch-Site: cross-site` desa yoki `Origin` boshqa
 *     domenniki bo'lsa — rad etiladi.
 */
function crossSiteReason(request: NextRequest): string | null {
  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') return 'So‘rov turi noto‘g‘ri';

  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return 'Boshqa saytdan yuborilgan so‘rov';

  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (!host || originHost !== host) return 'Boshqa saytdan yuborilgan so‘rov';
  }
  return null;
}

/**
 * Tanani HAQIQIY baytlar bo'yicha cheklab o'qiydi. `Content-Length` ga
 * ishonib bo'lmaydi: u bo'lmasligi (chunked) yoki yolg'on bo'lishi mumkin.
 */
async function readLimited(request: NextRequest, limit: number): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const blocked = crossSiteReason(request);
  if (blocked) return reject(403, blocked);

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  // Qattiq chegaradan oshgani umuman o'qilmaydi.
  if (contentLength > MAX_UPLOAD_BYTES) return tooLarge(MAX_UPLOAD_BYTES);

  const text = await readLimited(request, MAX_UPLOAD_BYTES);
  if (text === null) return tooLarge(MAX_UPLOAD_BYTES);

  let body: unknown;
  try {
    body = JSON.parse(text);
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
  if (Buffer.byteLength(text, 'utf8') > limit) return tooLarge(limit);

  const response = await dispatch(body, request.headers.get('user-agent') ?? undefined);

  // Har doim 200 — xato ma'lumoti javob tanasida (`ok: false`).
  // Klient uchun yagona ishlov berish yo'li bo'ladi.
  return NextResponse.json(response, {
    headers: { 'cache-control': 'no-store' },
  });
}
