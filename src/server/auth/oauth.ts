/**
 * Google (OpenID Connect) va Telegram orqali kirish.
 *
 * Tayyor kutubxona ishlatilmagan — oqim standart va qisqa, kutubxona esa
 * o'z sessiya modelini majburlagan bo'lardi. Muhim himoyalar:
 *  - `state` — CSRF'ga qarshi, bazada saqlanadi va bir marta ishlatiladi;
 *  - PKCE (`code_verifier`/`code_challenge`) — kod ushlab qolinsa ham foydasiz;
 *  - `id_token` imzosi Google'ning JWKS kalitlari bilan tekshiriladi.
 *
 * Provayder sozlanmagan bo'lsa (env yo'q) — tugma umuman ko'rsatilmaydi.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import { db } from '@/db';
import { authStates } from '@/db/schema';
import { AppError } from '@/shared/api';
import type { AuthProvider } from '@/shared/types';
import { appUrl } from './mailer';

// ---------------------------------------------------------------------------
// Sozlamalar
// ---------------------------------------------------------------------------

export function googleEnabled(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/**
 * `t.me` havolasi sof bot nomidan yig'iladi. Sozlamaga `@nom`, `t.me/nom`
 * yoki to'liq havola yozilgan bo'lsa ham shu yerda tozalanadi — aks holda
 * havola buzuq chiqadi va xato faqat Telegramda ko'rinadi.
 */
export function telegramBotUsername(): string | null {
  const raw = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim();
  if (!raw) return null;

  const name = raw
    .replace(/^https?:\/\//i, '')
    .replace(/^(?:t|telegram)\.me\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');

  if (!/^[A-Za-z0-9_]{5,32}$/.test(name)) {
    console.warn(
      `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME («${raw}») bot nomiga o‘xshamaydi — ` +
        'faqat nomni yozing, masalan `moliyapro_bot`. Telegram tugmasi ko‘rsatilmaydi.',
    );
    return null;
  }
  return name;
}

let tokenWhitespaceWarned = false;

/**
 * Bot tokeni — chetidagi bo'sh joylar OLIB TASHLANGAN holda.
 *
 * Nega alohida funksiya: token panelga (Vercel, `.env`) nusxalanganda oxirida
 * ko'rinmas qator tashlash qolib ketishi juda oson. Bunday token bilan Bot
 * API **ishlayveradi** — manzilni tahlil qiluvchi bunday belgilarni o'zi
 * tashlab yuboradi. Imzo esa ishlamaydi: u kalit sifatida SATRNING O'ZINI
 * oladi, ya'ni bitta `\n` butunlay boshqa natija beradi.
 *
 * Natijada eng chalg'ituvchi holat tug'iladi: bot xabar yozadi, tugmalar
 * ishlaydi, lekin kirishda «Telegram imzosi tasdiqlanmadi» chiqadi. Shuning
 * uchun token BARCHA joyda faqat shu yerdan olinadi.
 */
export function telegramBotToken(): string | null {
  const raw = process.env.TELEGRAM_BOT_TOKEN;
  if (!raw) return null;

  const token = raw.trim();
  if (token === '') return null;

  if (token !== raw && !tokenWhitespaceWarned) {
    tokenWhitespaceWarned = true;
    console.warn(
      'TELEGRAM_BOT_TOKEN chetida ortiqcha bo‘sh joy (yoki qator tashlash) bor edi — ' +
        'olib tashlandi. Sozlamada tokenni bo‘sh joysiz saqlagan ma’qul: aks holda ' +
        'bot ishlaydi-yu, imzo tekshiruvi yiqiladi.',
    );
  }
  return token;
}

export function telegramEnabled(): boolean {
  return Boolean(telegramBotToken() && telegramBotUsername());
}

export interface ExternalProfile {
  provider: AuthProvider;
  providerAccountId: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
}

// ---------------------------------------------------------------------------
// Holat (state) — CSRF va PKCE
// ---------------------------------------------------------------------------

function base64url(input: Buffer): string {
  return input.toString('base64url');
}

export interface StatePayload {
  redirectTo?: string | null;
  inviteToken?: string | null;
}

export async function createState(provider: AuthProvider, payload: StatePayload) {
  const state = base64url(randomBytes(24));
  const codeVerifier = base64url(randomBytes(32));

  await db.delete(authStates).where(lt(authStates.expiresAt, new Date()));
  await db.insert(authStates).values({
    state,
    provider,
    codeVerifier,
    redirectTo: payload.redirectTo ?? null,
    inviteToken: payload.inviteToken ?? null,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });

  return {
    state,
    codeVerifier,
    codeChallenge: base64url(createHash('sha256').update(codeVerifier).digest()),
  };
}

/** Holatni o'qiydi va darhol o'chiradi — takroriy ishlatib bo'lmaydi. */
export async function consumeState(provider: AuthProvider, state: string) {
  if (typeof state !== 'string' || state.length < 16) return null;
  const rows = await db
    .delete(authStates)
    .where(and(eq(authStates.state, state), eq(authStates.provider, provider), gt(authStates.expiresAt, new Date())))
    .returning();
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export async function googleRedirectUri(): Promise<string> {
  return `${await appUrl()}/api/auth/google/callback`;
}

export async function googleAuthorizationUrl(payload: StatePayload): Promise<string> {
  if (!googleEnabled()) throw new AppError('VALIDATION', 'Google orqali kirish sozlanmagan');

  const { state, codeChallenge } = await createState('google', payload);
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID!);
  url.searchParams.set('redirect_uri', await googleRedirectUri());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

interface GoogleIdTokenClaims {
  iss?: string;
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  exp?: number;
}

interface Jwk {
  kid?: string;
  n?: string;
  e?: string;
  kty?: string;
  alg?: string;
}

/** `id_token` imzosini Google'ning ochiq kalitlari bilan tekshiradi. */
async function verifyIdToken(idToken: string): Promise<GoogleIdTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new AppError('UNAUTHENTICATED', 'Google javobi noto‘g‘ri');

  const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];
  const header = JSON.parse(Buffer.from(rawHeader, 'base64url').toString()) as { kid?: string; alg?: string };
  const claims = JSON.parse(Buffer.from(rawPayload, 'base64url').toString()) as GoogleIdTokenClaims;

  const response = await fetch(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new AppError('INTERNAL', 'Google kalitlarini olib bo‘lmadi');
  const { keys } = (await response.json()) as { keys: Jwk[] };

  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new AppError('UNAUTHENTICATED', 'Google imzo kaliti topilmadi');

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty!, n: jwk.n!, e: jwk.e!, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    Buffer.from(rawSignature, 'base64url'),
    Buffer.from(`${rawHeader}.${rawPayload}`),
  );
  if (!valid) throw new AppError('UNAUTHENTICATED', 'Google imzosi tasdiqlanmadi');

  if (claims.aud !== process.env.GOOGLE_CLIENT_ID) {
    throw new AppError('UNAUTHENTICATED', 'Google javobi boshqa ilovaga tegishli');
  }
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') {
    throw new AppError('UNAUTHENTICATED', 'Google javobi noto‘g‘ri manbadan');
  }
  if (!claims.exp || claims.exp * 1000 < Date.now()) {
    throw new AppError('UNAUTHENTICATED', 'Google javobi muddati o‘tgan');
  }
  if (!claims.sub) throw new AppError('UNAUTHENTICATED', 'Google javobida foydalanuvchi yo‘q');

  return claims;
}

export async function exchangeGoogleCode(code: string, codeVerifier: string): Promise<ExternalProfile> {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: await googleRedirectUri(),
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    console.error('Google token almashinuvi muvaffaqiyatsiz:', await response.text().catch(() => ''));
    throw new AppError('UNAUTHENTICATED', 'Google bilan kirish amalga oshmadi');
  }

  const payload = (await response.json()) as { id_token?: string };
  if (!payload.id_token) throw new AppError('UNAUTHENTICATED', 'Google javobida id_token yo‘q');

  const claims = await verifyIdToken(payload.id_token);
  const email = claims.email?.toLowerCase() ?? null;

  return {
    provider: 'google',
    providerAccountId: claims.sub!,
    email,
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    displayName: claims.name?.trim() || email?.split('@')[0] || 'Foydalanuvchi',
    avatarUrl: claims.picture ?? null,
  };
}

// ---------------------------------------------------------------------------
// Telegram Login Widget
// ---------------------------------------------------------------------------

export interface TelegramPayload {
  id?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date?: string;
  hash?: string;
}

/**
 * Telegram imzosini tekshiradi.
 *
 * Qoida: `data_check_string` — `hash`dan boshqa barcha maydonlar `kalit=qiymat`
 * ko'rinishida, alifbo tartibida, `\n` bilan ulanadi. Kalit — bot tokenining
 * SHA-256 xeshi. Natija HMAC-SHA256 bilan solishtiriladi.
 */
export function verifyTelegramPayload(payload: TelegramPayload): ExternalProfile {
  const botToken = telegramBotToken();
  if (!botToken) throw new AppError('VALIDATION', 'Telegram orqali kirish sozlanmagan', 'sozlama');

  const { hash, ...rest } = payload;
  if (!hash || !rest.id) throw new AppError('UNAUTHENTICATED', 'Telegram javobi to‘liq emas', 'notoliq');

  const checkString = Object.keys(rest)
    .filter((key) => rest[key as keyof typeof rest] !== undefined)
    .sort()
    .map((key) => `${key}=${String(rest[key as keyof typeof rest])}`)
    .join('\n');

  const secret = createHash('sha256').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(checkString).digest('hex');

  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    // Bu deyarli har doim sozlama xatosi: `TELEGRAM_BOT_TOKEN` bot nomiga
    // mos kelmayapti, ya'ni token boshqa botniki.
    throw new AppError('UNAUTHENTICATED', 'Telegram imzosi tasdiqlanmadi', 'imzo');
  }

  // Eski javobni qayta ishlatishning oldini olamiz (24 soat).
  const authDate = Number(rest.auth_date ?? 0);
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > 86_400) {
    throw new AppError('UNAUTHENTICATED', 'Telegram javobi muddati o‘tgan, qaytadan urining', 'muddat');
  }

  const name = [rest.first_name, rest.last_name].filter(Boolean).join(' ').trim();
  return {
    provider: 'telegram',
    providerAccountId: String(rest.id),
    // Telegram email bermaydi.
    email: null,
    emailVerified: false,
    displayName: name || rest.username || `Telegram ${rest.id}`,
    avatarUrl: rest.photo_url ?? null,
  };
}
