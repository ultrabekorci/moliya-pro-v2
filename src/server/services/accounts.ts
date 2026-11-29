/**
 * Hisoblar (shaxslar) — tashkilotdan mustaqil.
 *
 * Uch xil kirish usuli bitta hisobga bog'lanadi:
 *  - email + parol,
 *  - Google (OpenID Connect),
 *  - Telegram (Login Widget).
 *
 * Bir odam Google bilan kirsa-yu, keyin o'sha email bilan parol o'rnatsa —
 * bu bitta hisob bo'lib qoladi (email bo'yicha bog'lanadi). Telegram email
 * bermaydi, shuning uchun u alohida hisob ochadi va keyin sozlamalardan
 * email/parol qo'shishi mumkin.
 */

import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { identities, organizationMembers, organizations, transactions, users } from '@/db/schema';
import type { IdentityRow, UserRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type { AuthProvider, PublicUser } from '@/shared/types';
import { requirePassword, requireString } from '@/shared/validation';
import { hashPassword, verifyPassword } from '../password';
import { destroyAllSessionsFor } from '../session';
import type { ExternalProfile } from '../auth/oauth';
import { consumeToken, issueToken } from '../auth/tokens';
import { emailEnabled, sendPasswordResetEmail, sendVerificationEmail } from '../auth/mailer';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(value: unknown): string {
  const email = requireString(value, 'email', { min: 5, max: 160 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw validationError('Email manzil noto‘g‘ri', 'email');
  return email;
}

export async function toPublicUser(row: UserRow, identityRows?: IdentityRow[]): Promise<PublicUser> {
  const list = identityRows ?? (await db.select().from(identities).where(eq(identities.userId, row.id)));
  const providers: AuthProvider[] = list.map((item) => item.provider as AuthProvider);
  if (row.passwordHash) providers.unshift('password');

  return {
    id: row.id,
    email: row.email,
    login: row.login,
    displayName: row.displayName || row.email || row.login || 'Foydalanuvchi',
    avatarUrl: safeAvatarUrl(row.avatarUrl),
    emailVerified: row.emailVerifiedAt !== null,
    hasPassword: row.passwordHash !== null,
    providers,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
  };
}

export async function findById(userId: string): Promise<UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows[0] ?? null;
}

export async function findByEmail(email: string): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);
  return rows[0] ?? null;
}

/** Email yoki eski uslubdagi login bo'yicha topadi. */
export async function findByIdentifier(identifier: string): Promise<UserRow | null> {
  const value = identifier.trim().toLowerCase();
  if (value === '') return null;
  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${value} or lower(${users.login}) = ${value}`)
    .limit(1);
  return rows[0] ?? null;
}

export async function countUsers(): Promise<number> {
  const rows = await db.select({ total: sql<number>`count(*)::int` }).from(users);
  return rows[0]?.total ?? 0;
}

// ---------------------------------------------------------------------------
// Email + parol
// ---------------------------------------------------------------------------

export interface CreateAccountInput {
  email: string;
  password: string;
  displayName?: string;
  /** Taklif orqali kelgan bo'lsa email allaqachon tasdiqlangan hisoblanadi. */
  emailVerified?: boolean;
}

export async function createWithPassword(input: CreateAccountInput): Promise<UserRow> {
  const email = normalizeEmail(input.email);
  const password = requirePassword(input.password);
  const displayName =
    input.displayName && String(input.displayName).trim() !== ''
      ? requireString(input.displayName, 'ism', { min: 1, max: 60 })
      : (email.split('@')[0] ?? 'Foydalanuvchi');

  if (await findByEmail(email)) {
    throw validationError('Bu email bilan hisob allaqachon mavjud. Kiring yoki parolni tiklang.', 'email');
  }

  const rows = await db
    .insert(users)
    .values({
      email,
      displayName,
      passwordHash: await hashPassword(password),
      emailVerifiedAt: input.emailVerified ? new Date() : null,
    })
    .returning();

  const user = rows[0]!;
  if (!input.emailVerified) await requestEmailVerification(user);
  return user;
}

export async function verifyCredentials(identifier: string, password: string): Promise<UserRow | null> {
  const user = await findByIdentifier(identifier);
  // Foydalanuvchi topilmasa ham parol tekshiruviga teng vaqt sarflanadi.
  const hash = user?.passwordHash ?? DUMMY_HASH;
  const ok = await verifyPassword(String(password ?? ''), hash);
  return user && ok ? user : null;
}

const DUMMY_HASH = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

export async function changePassword(user: UserRow, currentPassword: string, newPassword: string): Promise<void> {
  if (user.passwordHash) {
    const ok = await verifyPassword(String(currentPassword ?? ''), user.passwordHash);
    if (!ok) throw validationError('Joriy parol noto‘g‘ri', 'currentPassword');
  }

  const next = requirePassword(newPassword, 'newPassword');
  if (user.passwordHash && (await verifyPassword(next, user.passwordHash))) {
    throw validationError('Yangi parol eskisidan farq qilsin', 'newPassword');
  }

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), updatedAt: new Date() })
    .where(eq(users.id, user.id));
  await destroyAllSessionsFor(user.id);
}

/** Google/Telegram bilan kirgan hisobga birinchi marta parol qo'yish. */
export async function setInitialPassword(user: UserRow, password: string): Promise<void> {
  if (user.passwordHash) {
    throw validationError('Parol allaqachon o‘rnatilgan — uni o‘zgartirish bo‘limidan yangilang', 'password');
  }
  if (!user.email) {
    throw validationError('Avval hisobingizga email manzil qo‘shing', 'password');
  }
  const next = requirePassword(password, 'password');
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), updatedAt: new Date() })
    .where(eq(users.id, user.id));
}

// ---------------------------------------------------------------------------
// Email tasdiqlash va parolni tiklash
// ---------------------------------------------------------------------------

export async function requestEmailVerification(user: UserRow): Promise<void> {
  if (!user.email || user.emailVerifiedAt) return;
  const token = await issueToken(user.id, 'verify_email');
  await sendVerificationEmail(user.email, token);
}

export async function verifyEmail(token: string): Promise<void> {
  const userId = await consumeToken(token, 'verify_email');
  if (!userId) throw new AppError('VALIDATION', 'Havola yaroqsiz yoki muddati o‘tgan');
  await db.update(users).set({ emailVerifiedAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId));
}

/**
 * Parolni tiklash so'rovi. Hisob topilmasa ham MUVAFFAQIYAT qaytariladi —
 * aks holda qaysi email ro'yxatdan o'tganini aniqlab olish mumkin bo'lardi.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  if (!emailEnabled()) {
    throw new AppError('VALIDATION', 'Email yuborish sozlanmagan. Administratordan parolni tiklashni so‘rang.');
  }
  const user = await findByEmail(normalizeEmail(email));
  if (!user || !user.email) return;

  const token = await issueToken(user.id, 'reset_password');
  await sendPasswordResetEmail(user.email, token);
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const userId = await consumeToken(token, 'reset_password');
  if (!userId) throw new AppError('VALIDATION', 'Havola yaroqsiz yoki muddati o‘tgan');

  const next = requirePassword(password, 'password');
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(next),
      // Havola emailga borgani uchun email tasdiqlangan hisoblanadi.
      emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));

  await destroyAllSessionsFor(userId);
}

// ---------------------------------------------------------------------------
// Tashqi provayderlar
// ---------------------------------------------------------------------------

/**
 * Avatar manzili bazaga va klientga faqat xavfsiz ko'rinishda o'tadi:
 * `https` va Bot API fayl manzili EMAS (unda bot tokeni turadi).
 */
export function safeAvatarUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    if (url.hostname === 'api.telegram.org') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Google/Telegram profilidan hisob topadi yoki yaratadi.
 *
 * Tartib:
 *  1. Shu provayder bilan avval bog'langan hisob bormi.
 *  2. Yo'q bo'lsa — TASDIQLANGAN email bo'yicha mavjud hisobga bog'laymiz.
 *  3. U ham bo'lmasa — yangi hisob.
 */
export async function findOrCreateFromProfile(
  profile: ExternalProfile,
  options: { allowCreate?: boolean } = {},
): Promise<UserRow> {
  const linked = await db
    .select({ user: users })
    .from(identities)
    .innerJoin(users, eq(users.id, identities.userId))
    .where(
      and(eq(identities.provider, profile.provider), eq(identities.providerAccountId, profile.providerAccountId)),
    )
    .limit(1);

  const avatarUrl = safeAvatarUrl(profile.avatarUrl);

  if (linked[0]) {
    const user = linked[0].user;
    // Avatar/ism o'zgargan bo'lishi mumkin — yangilab qo'yamiz.
    if (avatarUrl && avatarUrl !== user.avatarUrl) {
      await db.update(users).set({ avatarUrl }).where(eq(users.id, user.id));
    }
    return user;
  }

  if (profile.email && profile.emailVerified) {
    const existing = await findByEmail(profile.email);
    if (existing) {
      if (!existing.emailVerifiedAt) {
        // Email hech qachon tasdiqlanmagan — ya'ni hisobni kim ochgani
        // noma'lum: birov boshqa odamning emaili bilan oldindan ro'yxatdan
        // o'tib, egasi Google bilan kelishini kutayotgan bo'lishi mumkin.
        // Email egasi hozirgina isbotlandi, shuning uchun undan boshqa
        // barcha kirish yo'llari (parol, boshqa ulangan usullar, ochiq
        // sessiyalar) bekor qilinadi.
        await db
          .update(users)
          .set({ emailVerifiedAt: new Date(), passwordHash: null, updatedAt: new Date() })
          .where(eq(users.id, existing.id));
        await db.delete(identities).where(eq(identities.userId, existing.id));
        await destroyAllSessionsFor(existing.id);
      }
      await db.insert(identities).values({
        userId: existing.id,
        provider: profile.provider,
        providerAccountId: profile.providerAccountId,
        email: profile.email,
      });
      return (await findById(existing.id)) ?? existing;
    }
  }

  if (options.allowCreate === false) {
    // Telegram ichida: ulanmagan hisob uchun jimgina yangi akkaunt ochilmaydi —
    // odam avval mavjud akkauntiga ulashi yoki ataylab yangisini tanlashi kerak.
    throw new AppError('NOT_FOUND', 'Bu Telegram hisobi hali hech bir akkauntga ulanmagan', 'telegramNotLinked');
  }

  const created = await db
    .insert(users)
    .values({
      email: profile.email,
      emailVerifiedAt: profile.email && profile.emailVerified ? new Date() : null,
      displayName: profile.displayName,
      avatarUrl,
      passwordHash: null,
    })
    .returning();

  const user = created[0]!;
  await db.insert(identities).values({
    userId: user.id,
    provider: profile.provider,
    providerAccountId: profile.providerAccountId,
    email: profile.email,
  });
  return user;
}

/**
 * Mavjud hisobga tashqi usulni QO'SHADI (kirish emas, ulash).
 *
 * Bu Telegram uchun asosiy yo'l: saytda Google bilan yurgan odam o'z
 * hisobini Telegram ID siga bog'lab qo'yadi va shundan keyin bot ham, sayt
 * ham bitta hisobni ochadi. Bog'lanmasa, Telegram ichida ochilgan ilova
 * unga alohida hisob yasab yuborardi.
 */
export async function linkProvider(user: UserRow, profile: ExternalProfile): Promise<void> {
  const existing = await db
    .select()
    .from(identities)
    .where(and(eq(identities.provider, profile.provider), eq(identities.providerAccountId, profile.providerAccountId)))
    .limit(1);

  const found = existing[0];
  if (found) {
    if (found.userId === user.id) return; // Allaqachon ulangan — hech narsa qilmaymiz.
    // Telegram ichida avtomatik ochilib qolgan BO'SH akkaunt bo'lsa — usulni
    // shu akkauntga ko'chiramiz, bo'sh akkaunt va uning tashkilotini olib tashlaymiz.
    const emptyOrgs = await emptyAccountOrgs(found.userId);
    if (emptyOrgs) {
      await db.update(identities).set({ userId: user.id }).where(eq(identities.id, found.id));
      await destroyAllSessionsFor(found.userId);
      try {
        for (const organizationId of emptyOrgs) {
          await db.delete(organizations).where(eq(organizations.id, organizationId));
        }
        await db.delete(users).where(eq(users.id, found.userId));
      } catch {
        // Tozalab bo'lmasa ham zarari yo'q — bo'sh akkauntga endi kirib bo'lmaydi.
      }
      return;
    }
    throw new AppError(
      'CONFLICT',
      'Bu Telegram hisobi boshqa akkauntga ulangan va unda ma’lumotlar bor. Avval o‘sha akkauntga kirib, Telegramni uzing.',
    );
  }

  const mine = await db
    .select()
    .from(identities)
    .where(and(eq(identities.userId, user.id), eq(identities.provider, profile.provider)))
    .limit(1);
  if (mine[0]) {
    throw new AppError('CONFLICT', 'Bu usul allaqachon ulangan. Avval eskisini uzing.');
  }

  await db.insert(identities).values({
    userId: user.id,
    provider: profile.provider,
    providerAccountId: profile.providerAccountId,
    email: profile.email,
  });

  // Avatar bo'sh bo'lsa — Telegramnikini olib qo'yamiz.
  const avatarUrl = safeAvatarUrl(profile.avatarUrl);
  if (avatarUrl && !user.avatarUrl) {
    await db.update(users).set({ avatarUrl }).where(eq(users.id, user.id));
  }
}

/** Kirish usulini uzish. Oxirgi usulni uzib bo'lmaydi. */
export async function unlinkProvider(user: UserRow, provider: AuthProvider): Promise<void> {
  if (provider === 'password') {
    throw validationError('Parolni uzib bo‘lmaydi — uni faqat o‘zgartirish mumkin', 'provider');
  }

  const list = await db.select().from(identities).where(eq(identities.userId, user.id));
  const methods = list.length + (user.passwordHash ? 1 : 0);
  if (methods <= 1) {
    throw new AppError('CONFLICT', 'Bu yagona kirish usulingiz — uzib bo‘lmaydi. Avval parol o‘rnating.');
  }

  await db.delete(identities).where(and(eq(identities.userId, user.id), eq(identities.provider, provider)));
}

export async function touchLastLogin(userId: string): Promise<void> {
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
}

/**
 * Akkaunt «bo'sh»mi: parolsiz, yagona kirish usuli shu, tashkilotlarida
 * boshqa a'zo ham, bitta yozuv ham yo'q. Bo'sh bo'lsa — uning tashkilotlari
 * ro'yxati qaytadi (o'chirish uchun), aks holda `null`.
 */
async function emptyAccountOrgs(otherId: string): Promise<string[] | null> {
  const other = await findById(otherId);
  if (!other || other.passwordHash) return null;

  const methods = await db.select({ id: identities.id }).from(identities).where(eq(identities.userId, otherId));
  if (methods.length > 1) return null;

  const own = await db
    .select({ organizationId: organizationMembers.organizationId })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, otherId));
  for (const { organizationId } of own) {
    const [members] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(organizationMembers)
      .where(eq(organizationMembers.organizationId, organizationId));
    if ((members?.n ?? 0) > 1) return null;
    const [records] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(transactions)
      .where(eq(transactions.organizationId, organizationId));
    if ((records?.n ?? 0) > 0) return null;
  }
  return own.map((row) => row.organizationId);
}
