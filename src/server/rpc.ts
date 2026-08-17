/**
 * RPC yo'naltiruvchisi — serverga kiradigan YAGONA eshik.
 *
 * Har bir metod uchun kerakli ruxsat shu yerda e'lon qilingan. Yangi metod
 * qo'shilganda uni `GUARDS` ro'yxatiga kiritish shart, aks holda u umuman
 * chaqirilmaydi (fail-closed).
 */

import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { loginAttempts } from '@/db/schema';
import type { UserRow } from '@/db/schema';
import { AppError } from '@/shared/api';
import type {
  ApiMethod,
  ApiParams,
  ApiResult,
  RpcResponse,
  SessionInfo,
} from '@/shared/api';
import { can, effectivePermissions } from '@/shared/permissions';
import { TRANSACTION_KINDS } from '@/shared/types';
import type { Action, Resource, Role, TransactionKind } from '@/shared/types';
import { todayIso } from '@/shared/dates';
import { normalizeLogin } from '@/shared/validation';
import { verifyPassword } from './password';
import { createSession, destroySession, readSession, rotateSession, purgeExpiredSessions } from './session';
import * as audit from './services/audit';
import * as catalog from './services/catalog';
import * as configService from './services/config';
import * as fx from './services/fx';
import * as transactions from './services/transactions';
import * as users from './services/users';

type Guard =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | { kind: 'permission'; resource: Resource; action: Action };

const PUBLIC: Guard = { kind: 'public' };
const AUTH: Guard = { kind: 'authenticated' };

function perm(resource: Resource, action: Action): Guard {
  return { kind: 'permission', resource, action };
}

const GUARDS: Record<ApiMethod, Guard> = {
  'app.status': PUBLIC,
  'auth.setup': PUBLIC,
  'auth.login': PUBLIC,
  'auth.logout': AUTH,
  'auth.session': AUTH,
  'auth.changePassword': AUTH,

  'app.bootstrap': AUTH,

  // Ro'yxat uchun ruxsat tur bo'yicha `handle` ichida cheklanadi.
  'tx.list': AUTH,
  'tx.listGrouped': AUTH,
  'tx.save': AUTH,
  'tx.delete': AUTH,
  'tx.balances': AUTH,
  'tx.dashboard': perm('dashboard', 'view'),

  'catalog.get': AUTH,
  'catalog.saveFirm': perm('catalog', 'edit'),
  'catalog.saveAccount': perm('catalog', 'edit'),
  'catalog.savePoint': perm('catalog', 'edit'),
  'catalog.saveCategory': perm('catalog', 'edit'),
  'catalog.deleteFirm': perm('catalog', 'delete'),
  'catalog.deleteAccount': perm('catalog', 'delete'),
  'catalog.deletePoint': perm('catalog', 'delete'),
  'catalog.deleteCategory': perm('catalog', 'delete'),

  'users.list': perm('users', 'view'),
  'users.save': perm('users', 'edit'),
  'users.delete': perm('users', 'delete'),

  'config.get': AUTH,
  'config.save': perm('config', 'edit'),

  'fx.rate': AUTH,
  'fx.setManual': perm('config', 'edit'),

  'audit.list': perm('audit', 'view'),
};

function isApiMethod(value: unknown): value is ApiMethod {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(GUARDS, value);
}

function sessionInfo(user: UserRow, expiresAt: Date): SessionInfo {
  return {
    expiresAt: expiresAt.toISOString(),
    user: users.toPublicUser(user),
    permissions: effectivePermissions(user.role as Role, user.permissions),
  };
}

function actorOf(user: UserRow): audit.Actor {
  return { id: user.id, login: user.login };
}

function requirePermission(user: UserRow, resource: Resource, action: Action): void {
  const permissions = effectivePermissions(user.role as Role, user.permissions);
  if (!can(permissions, resource, action)) {
    throw new AppError('FORBIDDEN', 'Bu amal uchun ruxsatingiz yo‘q');
  }
}

function requireTransactionPermission(user: UserRow, kind: unknown, action: Action): void {
  const resource: Resource = kind === 'expense' ? 'expense' : kind === 'transfer' ? 'transfer' : 'income';
  requirePermission(user, resource, action);
}

/**
 * So'rovni foydalanuvchi ko'ra oladigan turlar bilan cheklaydi. Klient qanday
 * filtr yuborishidan qat'i nazar, ruxsatsiz tur natijaga tushmaydi.
 */
function scopeToVisibleKinds<T extends { filter?: { kinds?: TransactionKind[] } }>(query: T, user: UserRow): T {
  const permissions = effectivePermissions(user.role as Role, user.permissions);
  const visible = TRANSACTION_KINDS.filter((kind) => can(permissions, kind, 'view'));
  if (visible.length === 0) throw new AppError('FORBIDDEN', 'Yozuvlarni ko‘rish huquqingiz yo‘q');

  const requested = query.filter?.kinds;
  const kinds = requested && requested.length > 0 ? requested.filter((kind) => visible.includes(kind)) : visible;
  if (kinds.length === 0) throw new AppError('FORBIDDEN', 'Bu turdagi yozuvlarni ko‘rish huquqingiz yo‘q');

  return { ...query, filter: { ...(query.filter ?? {}), kinds } };
}

// ---------------------------------------------------------------------------
// Login urinishlarini cheklash
// ---------------------------------------------------------------------------

async function assertNotLockedOut(login: string): Promise<void> {
  const rows = await db.select().from(loginAttempts).where(eq(loginAttempts.login, login)).limit(1);
  const row = rows[0];
  if (!row?.lockedUntil) return;

  if (row.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((row.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new AppError('RATE_LIMITED', `Juda ko‘p noto‘g‘ri urinish. ${minutes} daqiqadan so‘ng qayta urining.`);
  }
  await db.delete(loginAttempts).where(eq(loginAttempts.login, login));
}

async function registerFailedLogin(login: string): Promise<void> {
  const config = await configService.getConfig();
  const rows = await db
    .insert(loginAttempts)
    .values({ login, attempts: 1 })
    .onConflictDoUpdate({
      target: loginAttempts.login,
      set: { attempts: sql`${loginAttempts.attempts} + 1`, updatedAt: new Date() },
    })
    .returning({ attempts: loginAttempts.attempts });

  const attempts = rows[0]?.attempts ?? 1;
  if (attempts >= config.maxLoginAttempts) {
    await db
      .update(loginAttempts)
      .set({
        lockedUntil: new Date(Date.now() + config.loginLockoutMinutes * 60_000),
        attempts: 0,
      })
      .where(eq(loginAttempts.login, login));
  }
}

async function clearFailedLogins(login: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.login, login));
}

/**
 * Foydalanuvchi topilmaganda ham parol tekshiruviga vaqt sarflanadi — mavjud
 * loginlarni javob vaqti bo'yicha aniqlash qiyinlashadi.
 */
const DUMMY_HASH = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

// ---------------------------------------------------------------------------
// Metodlar
// ---------------------------------------------------------------------------

async function handle<M extends ApiMethod>(
  method: M,
  params: ApiParams<M>,
  user: UserRow | null,
  userAgent: string | undefined,
): Promise<ApiResult<M>> {
  switch (method) {
    case 'app.status': {
      const config = await configService.getConfig();
      return {
        configured: (await users.countUsers()) > 0,
        organizationName: config.organizationName,
      } as ApiResult<M>;
    }

    case 'auth.setup': {
      const input = params as ApiParams<'auth.setup'>;
      const created = await users.createFirstAdmin(input.login, input.password);
      const config = await configService.getConfig();
      await catalog.seedDefaults(config.baseCurrency);
      const { expiresAt } = await createSession(created.id, userAgent);
      return sessionInfo(created, expiresAt) as ApiResult<M>;
    }

    case 'auth.login': {
      const input = params as ApiParams<'auth.login'>;
      const login = normalizeLogin(input.login);
      await assertNotLockedOut(login);

      const found = await users.findByLogin(login);
      const ok = await verifyPassword(String(input.password ?? ''), found?.passwordHash ?? DUMMY_HASH);

      if (!found || !ok) {
        await registerFailedLogin(login);
        throw new AppError('UNAUTHENTICATED', 'Login yoki parol noto‘g‘ri');
      }
      if (found.status !== 'active') {
        throw new AppError('FORBIDDEN', 'Profilingiz bloklangan. Administrator bilan bog‘laning.');
      }

      await clearFailedLogins(login);
      await users.touchLastLogin(found.id);
      void purgeExpiredSessions().catch(() => undefined);

      const { expiresAt } = await createSession(found.id, userAgent);
      await audit.record(actorOf(found), 'auth.login', 'user', found.id, null);
      return sessionInfo(found, expiresAt) as ApiResult<M>;
    }

    case 'auth.logout': {
      await destroySession();
      return { ok: true } as ApiResult<M>;
    }

    case 'auth.session': {
      const current = user!;
      const { expiresAt } = await rotateSession(current.id);
      return sessionInfo(current, expiresAt) as ApiResult<M>;
    }

    case 'auth.changePassword': {
      await users.changeOwnPassword(params as ApiParams<'auth.changePassword'>, user!);
      return { ok: true } as ApiResult<M>;
    }

    case 'app.bootstrap': {
      const [config, cat] = await Promise.all([configService.getConfig(), catalog.getCatalog()]);
      const today = todayIso(process.env.APP_TIMEZONE || 'UTC');
      const [balances, rates] = await Promise.all([
        transactions.balances({}),
        fx.currentRates(cat.accounts.map((account) => account.currency), today),
      ]);
      return {
        config,
        catalog: cat,
        balances,
        rates,
        today,
        serverTimeZone: process.env.APP_TIMEZONE || 'UTC',
      } as ApiResult<M>;
    }

    case 'tx.list':
      return (await transactions.list(
        scopeToVisibleKinds(params as ApiParams<'tx.list'>, user!),
      )) as ApiResult<M>;

    case 'tx.listGrouped':
      return (await transactions.listGrouped(
        scopeToVisibleKinds(params as ApiParams<'tx.listGrouped'>, user!),
      )) as ApiResult<M>;

    case 'tx.save': {
      const input = params as ApiParams<'tx.save'>;
      requireTransactionPermission(user!, input.kind, input.batchId ? 'edit' : 'create');
      return (await transactions.save(input, actorOf(user!))) as ApiResult<M>;
    }

    case 'tx.delete': {
      const input = params as ApiParams<'tx.delete'>;
      const kind = await transactions.batchKind(input.id);
      if (!kind) throw new AppError('NOT_FOUND', 'Yozuv topilmadi');
      requireTransactionPermission(user!, kind, 'delete');
      await transactions.remove(input.id, actorOf(user!));
      return { ok: true } as ApiResult<M>;
    }

    case 'tx.balances':
      return (await transactions.balances(params as ApiParams<'tx.balances'>)) as ApiResult<M>;

    case 'tx.dashboard':
      return (await transactions.dashboard(params as ApiParams<'tx.dashboard'>)) as ApiResult<M>;

    case 'catalog.get':
      return (await catalog.getCatalog()) as ApiResult<M>;

    case 'catalog.saveFirm': {
      const result = await catalog.saveFirm(params as ApiParams<'catalog.saveFirm'>);
      await audit.record(actorOf(user!), 'catalog.saveFirm', 'firm', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.saveAccount': {
      const result = await catalog.saveAccount(params as ApiParams<'catalog.saveAccount'>);
      await audit.record(actorOf(user!), 'catalog.saveAccount', 'account', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.savePoint': {
      const result = await catalog.savePoint(params as ApiParams<'catalog.savePoint'>);
      await audit.record(actorOf(user!), 'catalog.savePoint', 'point', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.saveCategory': {
      const result = await catalog.saveCategory(params as ApiParams<'catalog.saveCategory'>);
      await audit.record(actorOf(user!), 'catalog.saveCategory', 'category', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.deleteFirm': {
      const input = params as ApiParams<'catalog.deleteFirm'>;
      await catalog.deleteFirm(input.id);
      await audit.record(actorOf(user!), 'catalog.deleteFirm', 'firm', input.id, null);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.deleteAccount': {
      const input = params as ApiParams<'catalog.deleteAccount'>;
      await catalog.deleteAccount(input.id);
      await audit.record(actorOf(user!), 'catalog.deleteAccount', 'account', input.id, null);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.deletePoint': {
      const input = params as ApiParams<'catalog.deletePoint'>;
      await catalog.deletePoint(input.id);
      await audit.record(actorOf(user!), 'catalog.deletePoint', 'point', input.id, null);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.deleteCategory': {
      const input = params as ApiParams<'catalog.deleteCategory'>;
      await catalog.deleteCategory(input.id);
      await audit.record(actorOf(user!), 'catalog.deleteCategory', 'category', input.id, null);
      return { ok: true } as ApiResult<M>;
    }

    case 'users.list':
      return (await users.list()) as ApiResult<M>;

    case 'users.save':
      return (await users.save(params as ApiParams<'users.save'>, actorOf(user!))) as ApiResult<M>;

    case 'users.delete': {
      const input = params as ApiParams<'users.delete'>;
      await users.remove(input.id, actorOf(user!));
      return { ok: true } as ApiResult<M>;
    }

    case 'config.get':
      return (await configService.getConfig()) as ApiResult<M>;

    case 'config.save': {
      const saved = await configService.saveConfig(params as ApiParams<'config.save'>);
      await audit.record(actorOf(user!), 'config.save', 'config', 'app', params);
      return saved as ApiResult<M>;
    }

    case 'fx.rate': {
      const input = params as ApiParams<'fx.rate'>;
      return (await fx.getRate(input.date, input.currency)) as ApiResult<M>;
    }

    case 'fx.setManual': {
      const input = params as ApiParams<'fx.setManual'>;
      const result = await fx.setManualRate(input.date, input.currency, input.rate);
      await audit.record(actorOf(user!), 'fx.setManual', 'fx', `${input.currency}:${input.date}`, input);
      return result as ApiResult<M>;
    }

    case 'audit.list': {
      const input = params as ApiParams<'audit.list'>;
      return (await audit.list(input.offset, input.limit)) as ApiResult<M>;
    }

    default:
      throw new AppError('NOT_FOUND', `Noma'lum metod: ${String(method)}`);
  }
}

/** Kirish nuqtasi. Hech qanday istisno tashqariga chiqmaydi. */
export async function dispatch(request: unknown, userAgent?: string): Promise<RpcResponse> {
  try {
    if (typeof request !== 'object' || request === null) {
      throw new AppError('VALIDATION', 'So‘rov formati noto‘g‘ri');
    }
    const { method, params } = request as { method?: unknown; params?: unknown };
    if (!isApiMethod(method)) throw new AppError('NOT_FOUND', 'Noma’lum metod');

    const guard = GUARDS[method];
    let user: UserRow | null = null;

    if (guard.kind !== 'public') {
      const session = await readSession();
      if (!session) throw new AppError('UNAUTHENTICATED', 'Tizimga kiring');
      user = session.user;
      if (guard.kind === 'permission') requirePermission(user, guard.resource, guard.action);
    }

    const data = await handle(method, (params ?? {}) as ApiParams<typeof method>, user, userAgent);
    return { ok: true, data };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error: error.toRpcError() };
    console.error('RPC error:', error);
    // Ichki xatolar tafsiloti klientga chiqmaydi.
    return { ok: false, error: { code: 'INTERNAL', message: 'Serverda kutilmagan xatolik yuz berdi' } };
  }
}
