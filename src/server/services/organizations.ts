/**
 * Tashkilotlar (workspace) — ko'p-tashkilotlilikning yuragi.
 *
 * Har bir ro'yxatdan o'tgan odam O'Z tashkilotini ochadi. Bitta odam bir
 * nechta tashkilotga a'zo bo'lishi mumkin: huquqlar har birida alohida
 * saqlanadi (`organization_members`), sessiyada esa hozir ochilgan tashkilot
 * (`sessions.active_organization_id`) turadi.
 *
 * Yangi a'zo taklif havolasi orqali qo'shiladi. Havolaning o'zi emas, SHA-256
 * xeshi bazada saqlanadi — baza sizib chiqsa ham tayyor taklif qo'lga tushmaydi.
 */

import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  organizationInvites,
  organizationMembers,
  organizations,
  sessions,
  users,
} from '@/db/schema';
import type { InviteRow, MemberRow, OrganizationRow, UserRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type { InviteMemberInput, InvitePreview, UpdateMemberInput } from '@/shared/api';
import {
  effectivePermissions,
  isOwner,
  isSubsetPermissions,
  sanitizePermissions,
} from '@/shared/permissions';
import type {
  Membership,
  Organization,
  OrganizationMember,
  Permissions,
  Role,
  UserStatus,
} from '@/shared/types';
import { requireId, requireRole, requireString, requireUserStatus } from '@/shared/validation';
import { generateToken, hashToken } from '../auth/tokens';
import { appUrl, emailEnabled, sendInviteEmail } from '../auth/mailer';
import { getConfig, initializeConfig, invalidateConfigCache, renameInConfig } from './config';
import { seedDefaults } from './catalog';
import { safeAvatarUrl } from './accounts';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Xodimlarni boshqarayotgan odam: roli va HAQIQIY huquqlari. */
export interface MemberManager {
  userId: string;
  role: Role;
  permissions: Permissions;
}

/**
 * Huquqni oshirib olishning oldini oladi: `members` huquqi berilgan oddiy
 * xodim o'ziga yoki boshqaga o'zida yo'q huquqni (masalan administratorlikni)
 * bera olmaydi. Egasi va administratorda hamma huquq bor — ular uchun bu
 * tekshiruv doim o'tadi.
 */
function assertCanGrant(actor: { permissions: Permissions }, role: Role, permissions: Permissions): void {
  if (!isSubsetPermissions(effectivePermissions(role, permissions), actor.permissions)) {
    throw new AppError('FORBIDDEN', 'O‘zingizda yo‘q huquqni bera olmaysiz');
  }
}

/** O'zidan kuchliroq xodimni boshqarib bo'lmaydi. */
function assertCanManage(actor: { permissions: Permissions }, target: MemberRow): void {
  const current = effectivePermissions(target.role as Role, target.permissions);
  if (!isSubsetPermissions(current, actor.permissions)) {
    throw new AppError('FORBIDDEN', 'Sizdan ko‘proq huquqi bor xodimni o‘zgartira olmaysiz');
  }
}

// ---------------------------------------------------------------------------
// Ko'chirgichlar
// ---------------------------------------------------------------------------

export function toOrganization(row: OrganizationRow): Organization {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt.toISOString(),
  };
}

function toMembership(organization: OrganizationRow, member: MemberRow): Membership {
  return {
    organization: toOrganization(organization),
    role: member.role as Role,
    status: member.status as UserStatus,
    permissions: sanitizePermissions(member.permissions),
    joinedAt: member.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Slug
// ---------------------------------------------------------------------------

/** Lotin bo'lmagan harflar tashlanadi; bo'sh qolsa `tashkilot` ishlatiladi. */
function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base === '' ? 'tashkilot' : base;
}

async function freeSlug(name: string): Promise<string> {
  const base = slugify(name);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const taken = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(sql`lower(${organizations.slug}) = ${candidate}`)
      .limit(1);
    if (!taken[0]) return candidate;
  }
  // Amalda bu yerga yetib kelmaydi, lekin nom baribir yagona bo'lishi shart.
  return `${base}-${generateToken().slice(0, 8).toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// O'qish
// ---------------------------------------------------------------------------

export async function findById(organizationId: string): Promise<OrganizationRow | null> {
  const rows = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  return rows[0] ?? null;
}

export async function findMembership(userId: string, organizationId: string): Promise<MemberRow | null> {
  const rows = await db
    .select()
    .from(organizationMembers)
    .where(and(eq(organizationMembers.userId, userId), eq(organizationMembers.organizationId, organizationId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Foydalanuvchi a'zo bo'lgan barcha tashkilotlar — almashtirgich uchun. */
export async function listMemberships(userId: string): Promise<Membership[]> {
  const rows = await db
    .select({ organization: organizations, member: organizationMembers })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(eq(organizationMembers.userId, userId))
    .orderBy(asc(organizations.name));

  return rows.map((row) => toMembership(row.organization, row.member));
}

/** Sessiya ochilganda tanlanadigan birinchi tashkilot (bloklanganlari tashlanadi). */
export async function firstActiveOrganizationId(userId: string): Promise<string | null> {
  const rows = await db
    .select({ id: organizationMembers.organizationId })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(and(eq(organizationMembers.userId, userId), eq(organizationMembers.status, 'active')))
    .orderBy(asc(organizations.createdAt))
    .limit(1);
  return rows[0]?.id ?? null;
}

// ---------------------------------------------------------------------------
// Yaratish va tahrirlash
// ---------------------------------------------------------------------------

/**
 * Yangi tashkilot ochadi: yaratuvchi darhol `owner` bo'ladi, standart
 * sozlamalar va ma'lumotnomalar (hisoblar, kategoriyalar) yoziladi.
 */
export async function createOrganization(userId: string, rawName: unknown): Promise<OrganizationRow> {
  const name = requireString(rawName, 'tashkilot nomi', { min: 2, max: 80 });
  const slug = await freeSlug(name);

  const created = await db.transaction(async (tx) => {
    const rows = await tx.insert(organizations).values({ name, slug, createdBy: userId }).returning();
    const organization = rows[0]!;

    await tx.insert(organizationMembers).values({
      organizationId: organization.id,
      userId,
      role: 'owner',
      status: 'active',
      permissions: {},
    });

    return organization;
  });

  // Sozlama va katalog urug'i alohida — tranzaksiya ichida kesh bilan chalkashmasin.
  await initializeConfig(created.id, name);
  const config = await getConfig(created.id);
  await seedDefaults(created.id, config.baseCurrency);

  return created;
}

export async function rename(organizationId: string, rawName: unknown): Promise<Organization> {
  const name = requireString(rawName, 'tashkilot nomi', { min: 2, max: 80 });
  const rows = await db
    .update(organizations)
    .set({ name, updatedAt: new Date() })
    .where(eq(organizations.id, organizationId))
    .returning();

  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Tashkilot topilmadi');

  await renameInConfig(organizationId, name);
  return toOrganization(row);
}

// ---------------------------------------------------------------------------
// A'zolar
// ---------------------------------------------------------------------------

export async function members(organizationId: string): Promise<OrganizationMember[]> {
  const [joined, invited] = await Promise.all([
    db
      .select({ member: organizationMembers, user: users })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(eq(organizationMembers.organizationId, organizationId))
      .orderBy(asc(organizationMembers.createdAt)),
    db
      .select()
      .from(organizationInvites)
      .where(
        and(
          eq(organizationInvites.organizationId, organizationId),
          isNull(organizationInvites.acceptedAt),
          gt(organizationInvites.expiresAt, new Date()),
        ),
      )
      .orderBy(asc(organizationInvites.createdAt)),
  ]);

  const list: OrganizationMember[] = joined.map(({ member, user }) => ({
    userId: user.id,
    email: user.email,
    login: user.login,
    displayName: user.displayName,
    avatarUrl: safeAvatarUrl(user.avatarUrl),
    role: member.role as Role,
    status: member.status as UserStatus,
    permissions: sanitizePermissions(member.permissions),
    joinedAt: member.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    pending: false,
    inviteId: null,
  }));

  for (const invite of invited) {
    list.push({
      userId: '',
      email: invite.email,
      login: null,
      displayName: invite.email,
      avatarUrl: null,
      role: invite.role as Role,
      status: 'active',
      permissions: sanitizePermissions(invite.permissions),
      joinedAt: invite.createdAt.toISOString(),
      lastLoginAt: null,
      pending: true,
      inviteId: invite.id,
    });
  }

  return list;
}

async function countOwners(organizationId: string): Promise<number> {
  const rows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.role, 'owner')));
  return rows[0]?.total ?? 0;
}

/**
 * A'zoning roli/holati/huquqlarini o'zgartiradi.
 *
 * Egasi (`owner`) himoyalangan: uni faqat boshqa egasi o'zgartira oladi va
 * tashkilotda kamida bitta egasi qolishi shart — aks holda hech kim
 * sozlamalarga kira olmay qoladi.
 */
export async function updateMember(
  organizationId: string,
  actor: MemberManager,
  input: UpdateMemberInput,
): Promise<void> {
  const userId = requireId(input.userId, 'userId');
  const role = requireRole(input.role);
  const status: UserStatus = input.status === undefined ? 'active' : requireUserStatus(input.status);
  const permissions: Permissions =
    input.permissions === undefined ? {} : sanitizePermissions(input.permissions);

  const target = await findMembership(userId, organizationId);
  if (!target) throw new AppError('NOT_FOUND', 'Xodim topilmadi');

  if (isOwner(target.role as Role) && !isOwner(actor.role)) {
    throw new AppError('FORBIDDEN', 'Tashkilot egasini faqat egasi o‘zgartira oladi');
  }
  if (role === 'owner' && !isOwner(actor.role)) {
    throw new AppError('FORBIDDEN', 'Egasi huquqini faqat egasi bera oladi');
  }
  if (target.userId === actor.userId && isOwner(actor.role) && role !== 'owner') {
    throw new AppError('CONFLICT', 'O‘zingizdan egalik huquqini olib tashlay olmaysiz');
  }
  if (isOwner(target.role as Role) && role !== 'owner' && (await countOwners(organizationId)) <= 1) {
    throw new AppError('CONFLICT', 'Tashkilotda kamida bitta egasi qolishi kerak');
  }
  if (target.userId === actor.userId && status !== 'active') {
    throw new AppError('CONFLICT', 'O‘zingizni bloklay olmaysiz');
  }
  assertCanManage(actor, target);
  assertCanGrant(actor, role, permissions);

  await db
    .update(organizationMembers)
    .set({ role, status, permissions, updatedAt: new Date() })
    .where(eq(organizationMembers.id, target.id));

  // Bloklangan odam ochiq sessiyalarida ishlashda davom etmasligi kerak.
  // (Sessiya moduli emas, jadvalning o'zi ishlatiladi — aylanma import bo'lmasin.)
  if (status !== 'active') await db.delete(sessions).where(eq(sessions.userId, userId));
}

export async function removeMember(
  organizationId: string,
  actor: MemberManager,
  rawUserId: unknown,
): Promise<void> {
  const userId = requireId(rawUserId, 'userId');
  if (userId === actor.userId) {
    throw new AppError('CONFLICT', 'O‘zingizni ro‘yxatdan chiqara olmaysiz — «Tashkilotni tark etish»dan foydalaning');
  }

  const target = await findMembership(userId, organizationId);
  if (!target) throw new AppError('NOT_FOUND', 'Xodim topilmadi');

  if (isOwner(target.role as Role)) {
    throw new AppError('FORBIDDEN', 'Tashkilot egasini chiqarib bo‘lmaydi');
  }
  assertCanManage(actor, target);

  await db.delete(organizationMembers).where(eq(organizationMembers.id, target.id));
  await clearActiveOrganization(userId, organizationId);
}

/** Tashkilotni tark etish. Oxirgi egasi chiqib keta olmaydi. */
export async function leave(organizationId: string, userId: string): Promise<void> {
  const membership = await findMembership(userId, organizationId);
  if (!membership) throw new AppError('NOT_FOUND', 'Siz bu tashkilot a’zosi emassiz');

  if (isOwner(membership.role as Role) && (await countOwners(organizationId)) <= 1) {
    throw new AppError(
      'CONFLICT',
      'Siz yagona egasisiz. Avval boshqa xodimga egalik huquqini bering, keyin chiqing.',
    );
  }

  await db.delete(organizationMembers).where(eq(organizationMembers.id, membership.id));
  await clearActiveOrganization(userId, organizationId);
}

/** A'zolik tugagach sessiyalardagi ochiq tashkilotni bo'shatadi. */
async function clearActiveOrganization(userId: string, organizationId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ activeOrganizationId: null })
    .where(and(eq(sessions.userId, userId), eq(sessions.activeOrganizationId, organizationId)));
}

// ---------------------------------------------------------------------------
// Takliflar
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeInviteEmail(value: unknown): string {
  const email = requireString(value, 'email', { min: 5, max: 160 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw validationError('Email manzil noto‘g‘ri', 'email');
  return email;
}

export async function invite(
  organization: OrganizationRow,
  actor: { user: UserRow; role: Role; permissions: Permissions },
  input: InviteMemberInput,
): Promise<{ id: string; inviteUrl: string | null }> {
  const email = normalizeInviteEmail(input.email);
  const role = requireRole(input.role);
  const permissions = input.permissions === undefined ? {} : sanitizePermissions(input.permissions);

  if (role === 'owner' && !isOwner(actor.role)) {
    throw new AppError('FORBIDDEN', 'Egasi huquqini faqat egasi bera oladi');
  }
  assertCanGrant(actor, role, permissions);

  // Allaqachon a'zo bo'lgan odamni qayta taklif qilishning ma'nosi yo'q.
  const existingMember = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(and(eq(organizationMembers.organizationId, organization.id), sql`lower(${users.email}) = ${email}`))
    .limit(1);
  if (existingMember[0]) {
    throw new AppError('CONFLICT', 'Bu odam allaqachon tashkilot a’zosi', 'email');
  }

  // Eski, qabul qilinmagan takliflar bekor qilinadi — bitta odamga bitta amaldagi havola.
  await db
    .delete(organizationInvites)
    .where(
      and(
        eq(organizationInvites.organizationId, organization.id),
        eq(organizationInvites.email, email),
        isNull(organizationInvites.acceptedAt),
      ),
    );

  const token = generateToken();
  const rows = await db
    .insert(organizationInvites)
    .values({
      organizationId: organization.id,
      email,
      role,
      permissions,
      tokenHash: hashToken(token),
      invitedBy: actor.user.id,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })
    .returning({ id: organizationInvites.id });

  const inviteId = rows[0]!.id;
  const sent = await sendInviteEmail(email, token, organization.name, actor.user.displayName);

  // Email sozlanmagan bo'lsa havolani administratorning o'zi uzatadi.
  const url = `${await appUrl()}/invite?token=${encodeURIComponent(token)}`;
  return { id: inviteId, inviteUrl: sent && emailEnabled() ? null : url };
}

export async function cancelInvite(organizationId: string, rawId: unknown): Promise<void> {
  const id = requireId(rawId, 'id');
  const rows = await db
    .delete(organizationInvites)
    .where(and(eq(organizationInvites.id, id), eq(organizationInvites.organizationId, organizationId)))
    .returning({ id: organizationInvites.id });

  if (!rows[0]) throw new AppError('NOT_FOUND', 'Taklif topilmadi');
}

async function findLiveInvite(token: unknown): Promise<{ invite: InviteRow; organization: OrganizationRow } | null> {
  if (typeof token !== 'string' || token.length < 20) return null;

  const rows = await db
    .select({ invite: organizationInvites, organization: organizations })
    .from(organizationInvites)
    .innerJoin(organizations, eq(organizations.id, organizationInvites.organizationId))
    .where(
      and(
        eq(organizationInvites.tokenHash, hashToken(token)),
        isNull(organizationInvites.acceptedAt),
        gt(organizationInvites.expiresAt, new Date()),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
}

/** Taklif sahifasi uchun — kirmasdan turib ko'rsatiladigan ma'lumot. */
export async function invitePreview(token: unknown): Promise<InvitePreview> {
  const found = await findLiveInvite(token);
  if (!found) throw new AppError('NOT_FOUND', 'Taklif yaroqsiz yoki muddati o‘tgan');

  const account = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${found.invite.email}`)
    .limit(1);

  return {
    organizationName: found.organization.name,
    email: found.invite.email,
    role: found.invite.role as Role,
    accountExists: Boolean(account[0]),
  };
}

/**
 * Taklifni qabul qiladi. Token — yagona sir, shuning uchun havolani ochgan
 * hisob taklif emailidan farq qilsa ham a'zolik beriladi (odam boshqa
 * hisobiga qo'shishni tanlashi mumkin).
 */
export async function acceptInvite(token: unknown, userId: string): Promise<OrganizationRow> {
  const found = await findLiveInvite(token);
  if (!found) throw new AppError('NOT_FOUND', 'Taklif yaroqsiz yoki muddati o‘tgan');

  const { invite: row, organization } = found;

  await db.transaction(async (tx) => {
    const marked = await tx
      .update(organizationInvites)
      .set({ acceptedAt: new Date() })
      .where(and(eq(organizationInvites.id, row.id), isNull(organizationInvites.acceptedAt)))
      .returning({ id: organizationInvites.id });

    // Bir vaqtda ikki marta bosilsa ikkinchisi shu yerda to'xtaydi.
    if (!marked[0]) throw new AppError('CONFLICT', 'Taklif allaqachon ishlatilgan');

    await tx
      .insert(organizationMembers)
      .values({
        organizationId: organization.id,
        userId,
        role: row.role,
        status: 'active',
        permissions: row.permissions,
      })
      .onConflictDoNothing({ target: [organizationMembers.organizationId, organizationMembers.userId] });
  });

  invalidateConfigCache(organization.id);
  return organization;
}
