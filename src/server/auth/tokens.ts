/**
 * Bir martalik tokenlar: email tasdiqlash, parolni tiklash, taklif havolasi.
 *
 * Token faqat foydalanuvchiga yuboriladi; bazada uning SHA-256 xeshi saqlanadi.
 * Ya'ni baza nusxasi sizib chiqsa ham tayyor havola qo'lga tushmaydi.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { db } from '@/db';
import { authTokens } from '@/db/schema';

export type TokenKind = 'verify_email' | 'reset_password';

const TTL_MINUTES: Record<TokenKind, number> = {
  verify_email: 60 * 24 * 3,
  reset_password: 60,
};

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export function safeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

/** Yangi token yaratadi va shu turdagi eski tokenlarni bekor qiladi. */
export async function issueToken(userId: string, kind: TokenKind): Promise<string> {
  const token = generateToken();

  await db
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.usedAt)));

  await db.insert(authTokens).values({
    userId,
    kind,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + TTL_MINUTES[kind] * 60_000),
  });

  return token;
}

/**
 * Tokenni tekshiradi va DARHOL ishlatilgan deb belgilaydi (bir martalik).
 * Yaroqsiz bo'lsa `null` — sabab oshkor qilinmaydi.
 */
export async function consumeToken(token: string, kind: TokenKind): Promise<string | null> {
  if (typeof token !== 'string' || token.length < 20) return null;

  const rows = await db
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(token)),
        eq(authTokens.kind, kind),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .returning({ userId: authTokens.userId });

  return rows[0]?.userId ?? null;
}

/** Muddati o'tgan tokenlarni tozalaydi. */
export async function purgeExpiredTokens(): Promise<void> {
  await db.delete(authTokens).where(lt(authTokens.expiresAt, new Date()));
}
