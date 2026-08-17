/**
 * Foydalanuvchilarni boshqarish.
 *
 * Qoidalar:
 *  - login takrorlanmas (baza indeksi bilan kafolatlangan);
 *  - parol tahrirlashda ixtiyoriy — bo'sh qoldirilsa eskisi saqlanadi;
 *  - oxirgi faol administratorni o'chirish yoki bloklash mumkin emas;
 *  - parol o'zgarganda / bloklanganda barcha sessiyalar bekor qilinadi.
 */

import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import type { UserRow } from '@/db/schema';
import { AppError, validationError } from '@/shared/api';
import type { ChangePasswordInput, UserInput } from '@/shared/api';
import type { PublicUser, Role, UserStatus } from '@/shared/types';
import { effectivePermissions, sanitizePermissions } from '@/shared/permissions';
import {
  LIMITS,
  normalizeLogin,
  requirePassword,
  requireRole,
  requireString,
  requireUserStatus,
} from '@/shared/validation';
import { hashPassword, verifyPassword } from '../password';
import { destroyAllSessionsFor } from '../session';
import * as audit from './audit';
import type { Actor } from './audit';

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    login: row.login,
    displayName: row.displayName || row.login,
    role: row.role as Role,
    status: row.status as UserStatus,
    permissions: effectivePermissions(row.role as Role, row.permissions),
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
  };
}

export async function list(): Promise<PublicUser[]> {
  const rows = await db.select().from(users).orderBy(users.login);
  return rows.map(toPublicUser);
}

export async function findByLogin(login: string): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(${users.login}) = lower(${login})`)
    .limit(1);
  return rows[0] ?? null;
}

export async function countUsers(): Promise<number> {
  const rows = await db.select({ total: sql<number>`count(*)::int` }).from(users);
  return rows[0]?.total ?? 0;
}

async function activeAdminCount(excludeId?: string): Promise<number> {
  const condition = excludeId
    ? and(eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, excludeId))
    : and(eq(users.role, 'admin'), eq(users.status, 'active'));
  const rows = await db.select({ total: sql<number>`count(*)::int` }).from(users).where(condition);
  return rows[0]?.total ?? 0;
}

async function assertLoginFree(login: string, currentId: string | null): Promise<void> {
  const clash = await db
    .select({ id: users.id })
    .from(users)
    .where(
      currentId
        ? and(sql`lower(${users.login}) = lower(${login})`, ne(users.id, currentId))
        : sql`lower(${users.login}) = lower(${login})`,
    )
    .limit(1);
  if (clash.length > 0) throw validationError('Bunday login allaqachon band', 'login');
}

export async function save(input: UserInput, actor: Actor): Promise<{ id: string }> {
  const login = normalizeLogin(input.login);
  const role = requireRole(input.role);
  const status = input.status === undefined ? 'active' : requireUserStatus(input.status);
  const displayName =
    input.displayName === undefined || input.displayName === null || input.displayName === ''
      ? login
      : requireString(input.displayName, 'ism', { min: 1, max: LIMITS.nameMax });
  const permissions = sanitizePermissions(input.permissions ?? {});
  const id = input.id ? String(input.id) : null;

  await assertLoginFree(login, id);

  if (id) {
    const existing = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const current = existing[0];
    if (!current) throw new AppError('NOT_FOUND', 'Xodim topilmadi');

    const losingAdmin = current.role === 'admin' && (role !== 'admin' || status !== 'active');
    if (losingAdmin && (await activeAdminCount(current.id)) === 0) {
      throw new AppError('CONFLICT', 'Tizimda kamida bitta faol administrator qolishi shart');
    }

    const wantsPasswordChange = typeof input.password === 'string' && input.password.trim() !== '';
    const passwordHash = wantsPasswordChange ? await hashPassword(requirePassword(input.password)) : undefined;

    await db
      .update(users)
      .set({
        login,
        displayName,
        role,
        status,
        permissions,
        ...(passwordHash ? { passwordHash } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id));

    if (wantsPasswordChange || status !== 'active' || current.login !== login) {
      await destroyAllSessionsFor(id);
    }
    await audit.record(actor, 'user.update', 'user', id, { login, role, status });
    return { id };
  }

  const password = requirePassword(input.password, 'parol');
  const rows = await db
    .insert(users)
    .values({
      login,
      displayName,
      passwordHash: await hashPassword(password),
      role,
      status,
      permissions,
    })
    .returning({ id: users.id });

  const created = rows[0]!;
  await audit.record(actor, 'user.create', 'user', created.id, { login, role });
  return { id: created.id };
}

export async function remove(id: string, actor: Actor): Promise<void> {
  const existing = await db.select().from(users).where(eq(users.id, id)).limit(1);
  const user = existing[0];
  if (!user) throw new AppError('NOT_FOUND', 'Xodim topilmadi');
  if (user.id === actor.id) throw new AppError('CONFLICT', 'O‘zingizni o‘chira olmaysiz');
  if (user.role === 'admin' && (await activeAdminCount(user.id)) === 0) {
    throw new AppError('CONFLICT', 'Tizimda kamida bitta faol administrator qolishi shart');
  }

  await destroyAllSessionsFor(id);
  await db.delete(users).where(eq(users.id, id));
  await audit.record(actor, 'user.delete', 'user', id, { login: user.login });
}

export async function changeOwnPassword(input: ChangePasswordInput, current: UserRow): Promise<void> {
  const ok = await verifyPassword(String(input.currentPassword ?? ''), current.passwordHash);
  if (!ok) throw validationError('Joriy parol noto‘g‘ri', 'currentPassword');

  const next = requirePassword(input.newPassword, 'newPassword');
  if (await verifyPassword(next, current.passwordHash)) {
    throw validationError('Yangi parol eskisidan farq qilsin', 'newPassword');
  }

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), updatedAt: new Date() })
    .where(eq(users.id, current.id));

  await destroyAllSessionsFor(current.id);
  await audit.record({ id: current.id, login: current.login }, 'user.password', 'user', current.id, null);
}

/** Birinchi ishga tushirish: faqat foydalanuvchilar umuman bo'lmaganda ishlaydi. */
export async function createFirstAdmin(login: string, password: string): Promise<UserRow> {
  const normalized = normalizeLogin(login);
  const checked = requirePassword(password);

  if ((await countUsers()) > 0) {
    throw new AppError('CONFLICT', 'Tizim allaqachon sozlangan');
  }

  const rows = await db
    .insert(users)
    .values({
      login: normalized,
      displayName: normalized,
      passwordHash: await hashPassword(checked),
      role: 'admin',
      status: 'active',
      permissions: {},
    })
    .returning();

  const created = rows[0]!;
  await audit.record(
    { id: created.id, login: created.login },
    'user.bootstrap',
    'user',
    created.id,
    null,
  );
  return created;
}

export async function touchLastLogin(userId: string): Promise<void> {
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
}
