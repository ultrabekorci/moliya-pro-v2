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

/**
 * Sessiya Telegram mini ilovasi ichida ochilganini eslab qoladigan belgi.
 *
 * Telegram Web (`web.telegram.org`) mini ilovani `iframe` da ochadi, ya'ni
 * bizning sahifamiz u yerda «uchinchi tomon» hisoblanadi va `SameSite=Lax`
 * cookie umuman yuborilmaydi. Bunday sessiya uchun `SameSite=None; Secure`
 * kerak. Belgi alohida cookie'da turadi, chunki sessiya keyin ham
 * yangilanadi (`rotateSession`, tashkilot almashtirish) — o'shanda ham
 * qaysi rejimda ekanini bilish kerak.
 */
export const MINI_APP_COOKIE = 'moliya_tg';

const production = process.env.NODE_ENV === 'production';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

/**
 * Cookie'ning «qayerdan yuborilsin» qismi.
 *
 * `SameSite=None` faqat `Secure` bilan qabul qilinadi, shuning uchun
 * `http://localhost` da (ishlab chiqish) odatiy `Lax` ga qaytamiz — u yerda
 * mini ilova baribir to'g'ridan-to'g'ri ochiladi. `Partitioned` — brauzerlar
 * uchinchi tomon cookie'larini yopayotgani uchun: sessiya Telegram sahifasi
 * doirasida saqlanadi.
 */
function scopeOptions(crossSite: boolean): { sameSite: 'lax' | 'none'; secure: boolean; partitioned?: boolean } {
  if (crossSite && production) return { sameSite: 'none', secure: true, partitioned: true };
  return { sameSite: 'lax', secure: production };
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
  options: { miniApp?: boolean } = {},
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
  // Belgini bir marta mini ilova qo'yadi, keyingi sessiyalar (yangilash,
  // tashkilot almashtirish) uni shu yerdan o'qib turadi.
  const miniApp = options.miniApp ?? store.get(MINI_APP_COOKIE)?.value === '1';
  if (options.miniApp) {
    store.set(MINI_APP_COOKIE, '1', {
      httpOnly: true,
      path: '/',
      expires: new Date(Date.now() + 365 * 24 * 60 * 60_000),
      ...scopeOptions(true),
    });
  }

  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    path: '/',
    expires: expiresAt,
    ...scopeOptions(miniApp),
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

  // Sessiya, foydalanuvchi va ochiq tashkilotdagi a'zolik BITTA so'rovda —
  // har bir RPC shu yerdan o'tadi, ortiqcha borib-kelish qimmat.
  const rows = await db
    .select({
      user: users,
      expiresAt: sessions.expiresAt,
      activeOrganizationId: sessions.activeOrganizationId,
      organization: organizations,
      member: organizationMembers,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(
      organizationMembers,
      and(
        eq(organizationMembers.userId, sessions.userId),
        eq(organizationMembers.organizationId, sessions.activeOrganizationId),
      ),
    )
    .leftJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  if (row.expiresAt.getTime() < Date.now()) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
    // Server Component ichida cookie'ni o'zgartirib bo'lmaydi (Next 15 xato
    // tashlaydi) — u yerda faqat bazadagi yozuv o'chadi, cookie esa keyingi
    // Route Handler / Server Action'da yoki muddati tugab o'zi ketadi.
    try {
      const store = await cookies();
      store.delete(SESSION_COOKIE);
      store.delete(MINI_APP_COOKIE);
    } catch {
      // Server Component — e'tiborsiz.
    }
    return null;
  }

  let organization: OrganizationRow | null = null;
  let membership: MemberRow | null = null;

  if (row.activeOrganizationId) {
    if (row.member && row.organization && (row.member.status as UserStatus) === 'active') {
      organization = row.organization;
      membership = row.member;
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
  // Mini ilova belgisi ham ketadi: keyingi kirish uni qaytadan qo'yadi.
  store.delete(MINI_APP_COOKIE);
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
