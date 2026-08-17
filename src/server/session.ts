/**
 * Sessiyalar — `httpOnly` cookie + bazadagi yozuv.
 *
 * Token brauzerdagi JavaScript uchun ko'rinmaydi (`httpOnly`), shuning uchun
 * XSS orqali o'g'irlab bo'lmaydi. Bazada esa tokenning o'zi emas, SHA-256
 * xeshi saqlanadi: baza nusxasi sizib chiqsa ham tayyor token qo'lga tushmaydi.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { and, eq, lt } from 'drizzle-orm';
import { db } from '@/db';
import { sessions, users } from '@/db/schema';
import type { UserRow } from '@/db/schema';
import { AppError } from '@/shared/api';
import { getConfig } from './services/config';

export const SESSION_COOKIE = 'moliya_session';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export async function createSession(userId: string, userAgent?: string): Promise<{ expiresAt: Date }> {
  const config = await getConfig();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.sessionTtlMinutes * 60_000);

  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    expiresAt,
    userAgent: userAgent?.slice(0, 200) ?? null,
  });

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });

  return { expiresAt };
}

async function readToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

export interface SessionUser {
  user: UserRow;
  expiresAt: Date;
}

/** Joriy sessiyani qaytaradi yoki `null` (istisno tashlamaydi). */
export async function readSession(): Promise<SessionUser | null> {
  const token = await readToken();
  if (!token) return null;

  const rows = await db
    .select({ user: users, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  if (row.expiresAt.getTime() < Date.now()) {
    await destroySession();
    return null;
  }
  if (row.user.status !== 'active') {
    await destroySession();
    return null;
  }
  return { user: row.user, expiresAt: row.expiresAt };
}

/** Sessiya majburiy bo'lgan joylar uchun. */
export async function requireSession(): Promise<SessionUser> {
  const session = await readSession();
  if (!session) throw new AppError('UNAUTHENTICATED', 'Tizimga kiring');
  return session;
}

export async function destroySession(): Promise<void> {
  const token = await readToken();
  const store = await cookies();

  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }
  store.delete(SESSION_COOKIE);
}

/** Parol o'zgarganda yoki foydalanuvchi bloklanganda barcha qurilmalardan chiqarish. */
export async function destroyAllSessionsFor(userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

/** Muddati o'tgan sessiyalarni tozalaydi (cron yoki login paytida). */
export async function purgeExpiredSessions(): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}

/**
 * Sessiyani yangilaydi: eski yozuv o'chiriladi, yangisi yaratiladi.
 * Token aylanishi (rotation) — o'g'irlangan token uzoq yashamasligi uchun.
 */
export async function rotateSession(userId: string): Promise<{ expiresAt: Date }> {
  const token = await readToken();
  if (token) {
    await db.delete(sessions).where(and(eq(sessions.tokenHash, hashToken(token)), eq(sessions.userId, userId)));
  }
  return createSession(userId);
}

/** Ikki qiymatni vaqt bo'yicha doimiy solishtiradi. */
export function safeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}
