/**
 * Sessiyalar — `httpOnly` cookie + bazadagi yozuv.
 *
 * Token brauzerdagi JavaScript uchun ko'rinmaydi (`httpOnly`), shuning uchun
 * XSS orqali o'g'irlab bo'lmaydi. Bazada esa tokenning o'zi emas, SHA-256
 * xeshi saqlanadi: baza nusxasi sizib chiqsa ham tayyor token qo'lga tushmaydi.
 *
 * Sessiya bir vaqtning o'zida QAYSI TASHKILOT ochiqligini ham eslab qoladi
 * (`active_organization_id`), shuning uchun bitta brauzerda bir tashkilot,
 * boshqasida boshqasi ochiq turishi mumkin emas — almashtirish aniq amal.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { and, eq, lt } from 'drizzle-orm';
import { db } from '@/db';
import { organizationMembers, organizations, sessions, users } from '@/db/schema';
import type { MemberRow, OrganizationRow, UserRow } from '@/db/schema';
import { AppError } from '@/shared/api';
import type { Role, UserStatus } from '@/shared/types';
import { getConfig, DEFAULT_CONFIG } from './services/config';

export const SESSION_COOKIE = 'moliya_session';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

/**
 * Sessiya muddati ochiq tashkilot sozlamasidan olinadi. Hali hech qanday
 * tashkilotga a'zo bo'lmagan yangi hisob uchun standart qiymat ishlatiladi.
 */
async function sessionTtlMinutes(organizationId: string | null): Promise<number> {
  if (!organizationId) return DEFAULT_CONFIG.sessionTtlMinutes;
  try {
    return (await getConfig(organizationId)).sessionTtlMinutes;
  } catch {
    return DEFAULT_CONFIG.sessionTtlMinutes;
  }
}

export async function createSession(
  userId: string,
  organizationId: string | null,
  userAgent?: string,
): Promise<{ expiresAt: Date }> {
  const ttl = await sessionTtlMinutes(organizationId);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttl * 60_000);

  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    activeOrganizationId: organizationId,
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

export interface SessionState {
  user: UserRow;
  expiresAt: Date;
  /** Ochiq tashkilot. `null` — foydalanuvchi hali hech qayerga a'zo emas. */
  organization: OrganizationRow | null;
  membership: MemberRow | null;
}

/**
 * Joriy sessiyani qaytaradi yoki `null` (istisno tashlamaydi).
 *
 * Ochiq tashkilotdagi a'zolik bekor qilingan yoki bloklangan bo'lsa,
 * foydalanuvchi tizimdan chiqarilmaydi — shunchaki tashkilot yopiladi va
 * u qolgan tashkilotlaridan birini tanlashi mumkin.
 */
export async function readSession(): Promise<SessionState | null> {
  const token = await readToken();
  if (!token) return null;

  const rows = await db
    .select({ user: users, expiresAt: sessions.expiresAt, activeOrganizationId: sessions.activeOrganizationId })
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

  let organization: OrganizationRow | null = null;
  let membership: MemberRow | null = null;

  if (row.activeOrganizationId) {
    const found = await db
      .select({ organization: organizations, member: organizationMembers })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
      .where(
        and(
          eq(organizationMembers.userId, row.user.id),
          eq(organizationMembers.organizationId, row.activeOrganizationId),
        ),
      )
      .limit(1);

    const entry = found[0];
    if (entry && (entry.member.status as UserStatus) === 'active') {
      organization = entry.organization;
      membership = entry.member;
    } else {
      // A'zolik yo'q yoki bloklangan — sessiyadagi havolani bo'shatamiz.
      await db
        .update(sessions)
        .set({ activeOrganizationId: null })
        .where(eq(sessions.tokenHash, hashToken(token)));
    }
  }

  return { user: row.user, expiresAt: row.expiresAt, organization, membership };
}

/** Sessiya majburiy bo'lgan joylar uchun. */
export async function requireSession(): Promise<SessionState> {
  const session = await readSession();
  if (!session) throw new AppError('UNAUTHENTICATED', 'Tizimga kiring');
  return session;
}

/** Tashkilot kontekstini talab qiladigan metodlar uchun. */
export interface OrgContext {
  user: UserRow;
  organization: OrganizationRow;
  membership: MemberRow;
  role: Role;
  expiresAt: Date;
}

export function requireOrgContext(session: SessionState): OrgContext {
  if (!session.organization || !session.membership) {
    throw new AppError('FORBIDDEN', 'Avval tashkilot oching yoki taklifni qabul qiling');
  }
  return {
    user: session.user,
    organization: session.organization,
    membership: session.membership,
    role: session.membership.role as Role,
    expiresAt: session.expiresAt,
  };
}

/** Joriy sessiyada ochiq tashkilotni almashtiradi. */
export async function setActiveOrganization(userId: string, organizationId: string | null): Promise<void> {
  const token = await readToken();
  if (!token) throw new AppError('UNAUTHENTICATED', 'Tizimga kiring');

  await db
    .update(sessions)
    .set({ activeOrganizationId: organizationId })
    .where(and(eq(sessions.tokenHash, hashToken(token)), eq(sessions.userId, userId)));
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
 * Ochiq tashkilot saqlanib qoladi.
 */
export async function rotateSession(
  userId: string,
  organizationId: string | null,
): Promise<{ expiresAt: Date }> {
  const token = await readToken();
  if (token) {
    await db.delete(sessions).where(and(eq(sessions.tokenHash, hashToken(token)), eq(sessions.userId, userId)));
  }
  return createSession(userId, organizationId);
}

/** Ikki qiymatni vaqt bo'yicha doimiy solishtiradi. */
export function safeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}
