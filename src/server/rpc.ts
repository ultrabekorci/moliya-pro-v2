/**
 * RPC yo'naltiruvchisi — serverga kiradigan YAGONA eshik.
 *
 * Har bir metod uchun kerakli ruxsat shu yerda e'lon qilingan. Yangi metod
 * qo'shilganda uni `GUARDS` ro'yxatiga kiritish shart, aks holda u umuman
 * chaqirilmaydi (fail-closed).
 *
 * Tizim ko'p-tashkilotli, shuning uchun himoyaning uch pog'onasi bor:
 *  1. sessiya bormi;
 *  2. sessiyada ochiq tashkilot bormi va foydalanuvchi unda faol a'zomi;
 *  3. shu tashkilotdagi roli/huquqlari amalga yetadimi.
 * Servislar esa har doim `organizationId` bilan chaqiriladi — bir tashkilot
 * ma'lumoti boshqasiga hech qanday yo'l bilan chiqib ketmaydi.
 */

import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { loginAttempts } from '@/db/schema';
import type { MemberRow, OrganizationRow, UserRow } from '@/db/schema';
import { AppError } from '@/shared/api';
import type { ApiMethod, ApiParams, ApiResult, Bootstrap, RpcResponse, SessionInfo } from '@/shared/api';
import { can, effectivePermissions } from '@/shared/permissions';
import { TRANSACTION_KINDS } from '@/shared/types';
import type { Action, Permissions, Resource, Role, TransactionKind } from '@/shared/types';
import { todayIso } from '@/shared/dates';
import { optionalId, requireEnum, requireString } from '@/shared/validation';
import { AUTH_PROVIDERS } from '@/shared/types';
import {
  createSession,
  destroySession,
  purgeExpiredSessions,
  readSession,
  requireOrgContext,
  rotateSession,
  setActiveOrganization,
} from './session';
import type { OrgContext, SessionState } from './session';
import { emailEnabled } from './auth/mailer';
import { googleEnabled, telegramBotUsername, telegramEnabled } from './auth/oauth';
import * as telegramBot from './auth/telegram-bot';
import { miniAppEnabled, verifyInitData } from './auth/telegram-webapp';
import * as accounts from './services/accounts';
import * as ai from './services/ai';
import * as debt from './services/debt';
import * as audit from './services/audit';
import * as catalog from './services/catalog';
import * as configService from './services/config';
import * as fx from './services/fx';
import * as orgs from './services/organizations';
import * as importer from './services/import';
import * as payroll from './services/payroll';
import * as transactions from './services/transactions';

type Guard =
  /** Kirmasdan chaqirsa bo'ladi. */
  | { kind: 'public' }
  /** Sessiya kerak, tashkilot shart emas (masalan yangi tashkilot ochish). */
  | { kind: 'authenticated' }
  /** Sessiya + ochiq tashkilot kerak, ruxsat metod ichida tekshiriladi. */
  | { kind: 'organization' }
  /** Sessiya + ochiq tashkilot + aniq ruxsat. */
  | { kind: 'permission'; resource: Resource; action: Action };

const PUBLIC: Guard = { kind: 'public' };
const AUTH: Guard = { kind: 'authenticated' };
const ORG: Guard = { kind: 'organization' };

function perm(resource: Resource, action: Action): Guard {
  return { kind: 'permission', resource, action };
}

const GUARDS: Record<ApiMethod, Guard> = {
  'app.status': PUBLIC,
  'auth.options': PUBLIC,
  'auth.signUp': PUBLIC,
  'auth.signIn': PUBLIC,
  'auth.requestPasswordReset': PUBLIC,
  'auth.resetPassword': PUBLIC,
  'auth.verifyEmail': PUBLIC,
  'auth.logout': AUTH,
  'auth.session': AUTH,
  'auth.changePassword': AUTH,
  'auth.setPassword': AUTH,
  'auth.resendVerification': AUTH,
  'auth.unlinkProvider': AUTH,
  'auth.telegramStart': PUBLIC,
  'auth.telegramCheck': PUBLIC,
  'auth.telegramWebApp': PUBLIC,
  'auth.telegramLink': AUTH,

  'org.create': AUTH,
  'org.switch': AUTH,
  'org.invitePreview': PUBLIC,
  'org.acceptInvite': AUTH,
  'org.leave': ORG,
  'org.rename': perm('config', 'edit'),
  'org.members': perm('members', 'view'),
  'org.invite': perm('members', 'create'),
  'org.cancelInvite': perm('members', 'delete'),
  'org.updateMember': perm('members', 'edit'),
  'org.removeMember': perm('members', 'delete'),

  'app.bootstrap': ORG,

  // Ro'yxat uchun ruxsat tur bo'yicha `handle` ichida cheklanadi.
  'tx.list': ORG,
  'tx.listGrouped': ORG,
  'tx.save': ORG,
  'tx.delete': ORG,
  'tx.balances': ORG,
  'tx.balanceHistory': ORG,
  'tx.accountLedger': ORG,
  'tx.dashboard': perm('dashboard', 'view'),
  'tx.report': perm('dashboard', 'view'),
  'ai.summary': perm('dashboard', 'view'),

  'debt.list': perm('debt', 'view'),
  'debt.save': perm('debt', 'edit'),
  'debt.delete': perm('debt', 'delete'),
  'debt.pay': perm('debt', 'create'),
  'debt.deletePayment': perm('debt', 'delete'),

  'catalog.get': ORG,
  'catalog.saveFirm': perm('catalog', 'edit'),
  'catalog.saveAccount': perm('catalog', 'edit'),
  'catalog.savePoint': perm('catalog', 'edit'),
  'catalog.saveCategory': perm('catalog', 'edit'),
  'catalog.deleteFirm': perm('catalog', 'delete'),
  'catalog.deleteAccount': perm('catalog', 'delete'),
  'catalog.deletePoint': perm('catalog', 'delete'),
  'catalog.deleteCategory': perm('catalog', 'delete'),

  'config.get': ORG,
  'config.save': perm('config', 'edit'),

  'fx.rate': ORG,
  'fx.setManual': perm('config', 'edit'),

  'payroll.employees': perm('payroll', 'view'),
  'payroll.saveEmployee': perm('payroll', 'edit'),
  'payroll.deleteEmployee': perm('payroll', 'delete'),
  'payroll.deductionTypes': perm('payroll', 'view'),
  'payroll.saveDeductionType': perm('payroll', 'edit'),
  'payroll.deleteDeductionType': perm('payroll', 'delete'),
  'payroll.list': perm('payroll', 'view'),
  'payroll.get': perm('payroll', 'view'),
  'payroll.create': perm('payroll', 'create'),
  'payroll.setStatus': perm('payroll', 'edit'),
  'payroll.delete': perm('payroll', 'delete'),
  'payroll.saveLine': perm('payroll', 'edit'),
  'payroll.addLine': perm('payroll', 'edit'),
  'payroll.removeLine': perm('payroll', 'edit'),
  'payroll.pay': perm('payroll', 'edit'),
  'payroll.deletePayment': perm('payroll', 'edit'),

  // Ruxsat import TURIGA qarab tekshiriladi — oylik va yozuvlar boshqa-boshqa.
  'import.template': ORG,
  'import.preview': ORG,
  'import.apply': ORG,

  'audit.list': perm('audit', 'view'),
};

function isApiMethod(value: unknown): value is ApiMethod {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(GUARDS, value);
}

// ---------------------------------------------------------------------------
// Kontekst
// ---------------------------------------------------------------------------

interface Context {
  session: SessionState;
  user: UserRow;
  organization: OrganizationRow | null;
  membership: MemberRow | null;
}

function permissionsOf(membership: MemberRow | null): Permissions {
  if (!membership) return {};
  return effectivePermissions(membership.role as Role, membership.permissions);
}

async function sessionInfo(user: UserRow, expiresAt: Date, membership: MemberRow | null, organization: OrganizationRow | null): Promise<SessionInfo> {
  const [publicUser, memberships] = await Promise.all([
    accounts.toPublicUser(user),
    orgs.listMemberships(user.id),
  ]);

  return {
    expiresAt: expiresAt.toISOString(),
    user: publicUser,
    organization: organization ? orgs.toOrganization(organization) : null,
    role: membership ? (membership.role as Role) : null,
    permissions: permissionsOf(membership),
    memberships,
  };
}

/** Sessiyani qaytadan o'qib, yangilangan holatni qaytaradi. */
async function currentSessionInfo(): Promise<SessionInfo> {
  const session = await readSession();
  if (!session) throw new AppError('UNAUTHENTICATED', 'Tizimga kiring');
  return sessionInfo(session.user, session.expiresAt, session.membership, session.organization);
}

function actorOf(user: UserRow, organizationId: string): audit.Actor {
  return { id: user.id, login: user.email ?? user.login ?? user.displayName, organizationId };
}

function requirePermission(membership: MemberRow | null, resource: Resource, action: Action): void {
  if (!can(permissionsOf(membership), resource, action)) {
    throw new AppError('FORBIDDEN', 'Bu amal uchun ruxsatingiz yo‘q');
  }
}

/** Import turiga qarab kerakli huquqni talab qiladi. */
function requireImportPermission(membership: MemberRow | null, kind: unknown): void {
  if (kind === 'payroll') {
    requirePermission(membership, 'payroll', 'create');
    return;
  }
  // Yozuvlar importi katalogga ham yozadi.
  requirePermission(membership, 'income', 'create');
  requirePermission(membership, 'expense', 'create');
  requirePermission(membership, 'catalog', 'create');
}

function requireTransactionPermission(membership: MemberRow | null, kind: unknown, action: Action): void {
  const resource: Resource = kind === 'expense' ? 'expense' : kind === 'transfer' ? 'transfer' : 'income';
  requirePermission(membership, resource, action);
}

/** Foydalanuvchi ko'ra oladigan yozuv turlari. */
function visibleKinds(membership: MemberRow | null): TransactionKind[] {
  const permissions = permissionsOf(membership);
  return TRANSACTION_KINDS.filter((kind) => can(permissions, kind, 'view'));
}

/**
 * So'rovni foydalanuvchi ko'ra oladigan turlar bilan cheklaydi. Klient qanday
 * filtr yuborishidan qat'i nazar, ruxsatsiz tur natijaga tushmaydi.
 */
function scopeToVisibleKinds<T extends { filter?: { kinds?: TransactionKind[] } }>(
  query: T,
  membership: MemberRow | null,
): T {
  const visible = visibleKinds(membership);
  if (visible.length === 0) throw new AppError('FORBIDDEN', 'Yozuvlarni ko‘rish huquqingiz yo‘q');

  const requested = query.filter?.kinds;
  const kinds = requested && requested.length > 0 ? requested.filter((kind) => visible.includes(kind)) : visible;
  if (kinds.length === 0) throw new AppError('FORBIDDEN', 'Bu turdagi yozuvlarni ko‘rish huquqingiz yo‘q');

  return { ...query, filter: { ...(query.filter ?? {}), kinds } };
}

/**
 * Hisob qoldiqlarini ko'ra oladimi. Qoldiq barcha turdagi yozuvlar
 * yig'indisi, shuning uchun u yoki boshqaruv paneli huquqi, yoki BARCHA
 * turdagi yozuvlarni ko'rish huquqi bilan ochiladi. Masalan faqat oylik
 * huquqi bor xodim hisob qoldiqlarini ko'rmaydi.
 */
function canViewBalances(membership: MemberRow | null): boolean {
  const permissions = permissionsOf(membership);
  if (can(permissions, 'dashboard', 'view')) return true;
  return TRANSACTION_KINDS.every((kind) => can(permissions, kind, 'view'));
}

function requireBalancesPermission(membership: MemberRow | null): void {
  if (!canViewBalances(membership)) throw new AppError('FORBIDDEN', 'Hisob qoldiqlarini ko‘rish huquqingiz yo‘q');
}

// ---------------------------------------------------------------------------
// Kirish urinishlarini cheklash
// ---------------------------------------------------------------------------

/**
 * Global (eng yumshoq) chegara. Kirish tashkilot tanlanishidan oldin bo'ladi,
 * shuning uchun tashkilot sozlamasi faqat chegarani QATTIQROQ qila oladi:
 * foydalanuvchi a'zo bo'lgan tashkilotlar ichidagi eng qattiq qiymat olinadi.
 */
const LOGIN_LIMITS = {
  maxAttempts: Number(process.env.MAX_LOGIN_ATTEMPTS) || configService.DEFAULT_CONFIG.maxLoginAttempts,
  lockoutMinutes: Number(process.env.LOGIN_LOCKOUT_MINUTES) || configService.DEFAULT_CONFIG.loginLockoutMinutes,
};

async function loginLimitsFor(identifier: string): Promise<{ maxAttempts: number; lockoutMinutes: number }> {
  const limits = { ...LOGIN_LIMITS };
  try {
    const user = await accounts.findByIdentifier(identifier);
    if (!user) return limits;
    const memberships = await orgs.listMemberships(user.id);
    const configs = await Promise.all(
      memberships.map((membership) => configService.getConfig(membership.organization.id)),
    );
    for (const config of configs) {
      if (config.maxLoginAttempts > 0) limits.maxAttempts = Math.min(limits.maxAttempts, config.maxLoginAttempts);
      limits.lockoutMinutes = Math.max(limits.lockoutMinutes, config.loginLockoutMinutes);
    }
  } catch (error) {
    console.warn('Login limits:', error instanceof Error ? error.message : error);
  }
  return limits;
}

// ---------------------------------------------------------------------------
// AI so'rovlarini cheklash (Gemini kvotasi va xarajati)
// ---------------------------------------------------------------------------

const AI_LIMIT = {
  max: Number(process.env.AI_SUMMARY_LIMIT) || 20,
  windowMinutes: Number(process.env.AI_SUMMARY_WINDOW_MINUTES) || 60,
};

/**
 * Tashkilot bo'yicha belgilangan oynada ko'pi bilan `AI_LIMIT.max` ta so'rov.
 * Hisoblagich `login_attempts` jadvalida saqlanadi — server nusxalari
 * (serverless) orasida ham umumiy bo'ladi.
 */
async function consumeAiQuota(organizationId: string): Promise<void> {
  const identifier = `ai-summary:${organizationId}`;
  const now = new Date();
  const windowEnd = new Date(now.getTime() + AI_LIMIT.windowMinutes * 60_000);
  const rows = await db
    .insert(loginAttempts)
    .values({ identifier, attempts: 1, lockedUntil: windowEnd })
    .onConflictDoUpdate({
      target: loginAttempts.identifier,
      set: {
        // Oyna tugagan bo'lsa — hisob qaytadan boshlanadi.
        attempts: sql`case when ${loginAttempts.lockedUntil} is null or ${loginAttempts.lockedUntil} <= ${now} then 1 else ${loginAttempts.attempts} + 1 end`,
        lockedUntil: sql`case when ${loginAttempts.lockedUntil} is null or ${loginAttempts.lockedUntil} <= ${now} then ${windowEnd} else ${loginAttempts.lockedUntil} end`,
        updatedAt: now,
      },
    })
    .returning({ attempts: loginAttempts.attempts, lockedUntil: loginAttempts.lockedUntil });

  const row = rows[0];
  if (row && row.attempts > AI_LIMIT.max) {
    const until = row.lockedUntil ?? windowEnd;
    const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));
    throw new AppError('RATE_LIMITED', `AI xulosasi so‘rovlari chegarasi tugadi. ${minutes} daqiqadan so‘ng urinib ko‘ring.`);
  }
}

async function assertNotLockedOut(identifier: string): Promise<void> {
  const rows = await db.select().from(loginAttempts).where(eq(loginAttempts.identifier, identifier)).limit(1);
  const row = rows[0];
  if (!row?.lockedUntil) return;

  if (row.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((row.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new AppError('RATE_LIMITED', `Juda ko‘p noto‘g‘ri urinish. ${minutes} daqiqadan so‘ng qayta urining.`);
  }
  await db.delete(loginAttempts).where(eq(loginAttempts.identifier, identifier));
}

async function registerFailedLogin(identifier: string): Promise<void> {
  const limits = await loginLimitsFor(identifier);
  const rows = await db
    .insert(loginAttempts)
    .values({ identifier, attempts: 1 })
    .onConflictDoUpdate({
      target: loginAttempts.identifier,
      set: { attempts: sql`${loginAttempts.attempts} + 1`, updatedAt: new Date() },
    })
    .returning({ attempts: loginAttempts.attempts });

  const attempts = rows[0]?.attempts ?? 1;
  if (attempts >= limits.maxAttempts) {
    await db
      .update(loginAttempts)
      .set({ lockedUntil: new Date(Date.now() + limits.lockoutMinutes * 60_000), attempts: 0 })
      .where(eq(loginAttempts.identifier, identifier));
  }
}

async function clearFailedLogins(identifier: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.identifier, identifier));
}

// ---------------------------------------------------------------------------
// Ro'yxatdan o'tish
// ---------------------------------------------------------------------------

function signUpEnabled(): boolean {
  return process.env.DISABLE_SIGNUP !== '1';
}

/**
 * Yangi hisob uchun boshlang'ich tashkilot. Taklif havolasi bilan kelgan
 * bo'lsa — o'sha tashkilotga qo'shiladi, aks holda o'z tashkilotini ochadi.
 */
async function onboard(user: UserRow, inviteToken: string | null | undefined): Promise<string | null> {
  if (inviteToken) {
    const organization = await orgs.acceptInvite(inviteToken, user.id);
    return organization.id;
  }

  const name = user.displayName.trim() === '' ? 'Mening tashkilotim' : `${user.displayName} tashkiloti`;
  const organization = await orgs.createOrganization(user.id, name.slice(0, 80));
  return organization.id;
}

/**
 * Google/Telegram uchun — hisobni topadi/yaratadi va sessiya ochadi.
 *
 * Sessiya cookie'si shu so'rov javobiga qo'yiladi, shuning uchun holat
 * qaytadan o'qilmaydi: `SessionInfo` shu yerda yig'iladi.
 */
export async function completeExternalSignIn(
  profile: Parameters<typeof accounts.findOrCreateFromProfile>[0],
  options: { inviteToken?: string | null; userAgent?: string; miniApp?: boolean; allowCreate?: boolean } = {},
): Promise<SessionInfo> {
  const user = await accounts.findOrCreateFromProfile(profile, {
    ...(options.allowCreate === undefined ? {} : { allowCreate: options.allowCreate }),
  });

  let organizationId = await orgs.firstActiveOrganizationId(user.id);
  if (options.inviteToken) {
    const organization = await orgs.acceptInvite(options.inviteToken, user.id).catch(() => null);
    if (organization) organizationId = organization.id;
  }
  // Hech qayerga a'zo bo'lmasa — o'ziga tashkilot ochiladi.
  const orgId = organizationId ?? (await onboard(user, null));

  await accounts.touchLastLogin(user.id);
  const { expiresAt } = await createSession(user.id, orgId, options.userAgent, {
    ...(options.miniApp === undefined ? {} : { miniApp: options.miniApp }),
  });

  // `onboard` tashkilot ochmasligi ham mumkin — o'shanda odam hali hech
  // qayerga a'zo emas va uni nomlash sahifasi kutadi.
  const [membership, organization] = orgId
    ? await Promise.all([orgs.findMembership(user.id, orgId), orgs.findById(orgId)])
    : [null, null];
  return sessionInfo(user, expiresAt, membership, organization);
}

// ---------------------------------------------------------------------------
// Metodlar
// ---------------------------------------------------------------------------

async function handle<M extends ApiMethod>(
  method: M,
  params: ApiParams<M>,
  context: Context,
  userAgent: string | undefined,
): Promise<ApiResult<M>> {
  switch (method) {
    // -- Ochiq -------------------------------------------------------------
    case 'app.status':
      return {
        signUpEnabled: signUpEnabled(),
        appName: process.env.NEXT_PUBLIC_APP_NAME || 'Moliya-Pro',
      } as ApiResult<M>;

    case 'auth.options':
      // Sozlama xatosini bir marta jurnalga chiqaradi (natijasi kutilmaydi).
      if (telegramEnabled()) {
        void telegramBot.checkBotIdentity().catch(() => undefined);
        // Webhook va mini ilova tugmasi o'zi sozlanadi — BotFather'da qo'lda
        // hech narsa qilish shart emas. Ichida 5 daqiqalik keshi bor.
        if (miniAppEnabled()) void telegramBot.ensureBotSetup().catch(() => undefined);
      }
      return {
        password: true,
        google: googleEnabled(),
        telegram: telegramEnabled(),
        telegramBotUsername: telegramBotUsername(),
        telegramMiniApp: miniAppEnabled(),
        emailEnabled: emailEnabled(),
      } as ApiResult<M>;

    case 'auth.signUp': {
      if (!signUpEnabled()) {
        throw new AppError('FORBIDDEN', 'Ochiq ro‘yxatdan o‘tish o‘chirilgan. Taklif havolasini so‘rang.');
      }
      const input = params as ApiParams<'auth.signUp'>;
      // Taklif emailni faqat O'SHA email uchun tasdiqlaydi. Aks holda istalgan
      // taklif havolasi bilan begona emailni «tasdiqlangan» qilib olish
      // mumkin bo'lardi.
      const invited = input.inviteToken
        ? await orgs.invitePreview(input.inviteToken).catch(() => null)
        : null;
      const email = accounts.normalizeEmail(input.email);
      const created = await accounts.createWithPassword({
        email,
        password: input.password,
        ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
        emailVerified: invited !== null && invited.email.toLowerCase() === email,
      });

      const organizationId = await onboard(created, input.inviteToken);
      await accounts.touchLastLogin(created.id);
      const { expiresAt } = await createSession(created.id, organizationId, userAgent);

      const membership = organizationId ? await orgs.findMembership(created.id, organizationId) : null;
      const organization = organizationId ? await orgs.findById(organizationId) : null;
      return (await sessionInfo(created, expiresAt, membership, organization)) as ApiResult<M>;
    }

    case 'auth.signIn': {
      const input = params as ApiParams<'auth.signIn'>;
      const identifier = requireString(input.identifier, 'email', { min: 1, max: 160 }).toLowerCase();
      await assertNotLockedOut(identifier);

      const found = await accounts.verifyCredentials(identifier, String(input.password ?? ''));
      if (!found) {
        await registerFailedLogin(identifier);
        throw new AppError('UNAUTHENTICATED', 'Email yoki parol noto‘g‘ri');
      }

      await clearFailedLogins(identifier);
      await accounts.touchLastLogin(found.id);
      void purgeExpiredSessions().catch(() => undefined);

      const organizationId = await orgs.firstActiveOrganizationId(found.id);
      const { expiresAt } = await createSession(found.id, organizationId, userAgent);

      const membership = organizationId ? await orgs.findMembership(found.id, organizationId) : null;
      const organization = organizationId ? await orgs.findById(organizationId) : null;
      if (organizationId) {
        await audit.record(actorOf(found, organizationId), 'auth.signIn', 'user', found.id, null);
      }
      return (await sessionInfo(found, expiresAt, membership, organization)) as ApiResult<M>;
    }

    /**
     * Telegram bot orqali kirishning boshlanishi.
     *
     * Widget yo'lidan farqi: bu yerda sayt havola beradi, tasdiqni esa odam
     * botning o'zida bosadi — Telegramning tasdiq xabariga bog'liq emas.
     */
    case 'auth.telegramStart': {
      if (!telegramEnabled()) throw new AppError('VALIDATION', 'Telegram orqali kirish sozlanmagan');
      const input = params as ApiParams<'auth.telegramStart'>;
      const invite = typeof input.inviteToken === 'string' && input.inviteToken !== '' ? input.inviteToken : null;
      return (await telegramBot.startLogin(invite)) as ApiResult<M>;
    }

    case 'auth.telegramCheck': {
      const input = params as ApiParams<'auth.telegramCheck'>;
      const claim = await telegramBot.claimLogin(input.linkCode, input.pollKey);
      if (claim.status !== 'ok') return { status: claim.status } as ApiResult<M>;

      void purgeExpiredSessions().catch(() => undefined);
      const session = await completeExternalSignIn(claim.profile, {
        inviteToken: claim.inviteToken,
        userAgent,
      });
      return { status: 'ok', session } as ApiResult<M>;
    }

    /**
     * Telegram ichidagi mini ilovadan kirish.
     *
     * Bu yerda hech qanday tugma bosilmaydi va hech narsa so'ralmaydi:
     * Telegram sahifaga imzolangan `initData` beradi, biz imzoni bot tokeni
     * bilan tekshiramiz va o'sha Telegram ID ga tegishli hisobga kiritamiz.
     * Hisob bo'lmasa — o'sha zahoti ochiladi (Telegram ID kalit bo'lib
     * qoladi, ya'ni odam har safar bir xil hisobga tushadi).
     */
    case 'auth.telegramWebApp': {
      if (!miniAppEnabled()) throw new AppError('VALIDATION', 'Telegram ichidagi ilova sozlanmagan');
      const input = params as ApiParams<'auth.telegramWebApp'>;
      const { profile, startParam } = verifyInitData(input.initData);

      // Taklif tokeni ikki yo'l bilan kelishi mumkin: sahifa manzilidan yoki
      // `t.me/bot/app?startapp=…` havolasidan (`start_param`).
      const explicit = typeof input.inviteToken === 'string' && input.inviteToken !== '' ? input.inviteToken : null;

      void purgeExpiredSessions().catch(() => undefined);
      const invite = explicit ?? startParam;
      return (await completeExternalSignIn(profile, {
        inviteToken: invite,
        userAgent,
        miniApp: true,
        // Taklif bilan kelgan yoki «Yangi akkaunt ochish»ni bosgan bo'lsa — yaratiladi.
        allowCreate: input.allowCreate === true || Boolean(invite),
      })) as ApiResult<M>;
    }

    case 'auth.requestPasswordReset': {
      const input = params as ApiParams<'auth.requestPasswordReset'>;
      await accounts.requestPasswordReset(input.email);
      return { ok: true } as ApiResult<M>;
    }

    case 'auth.resetPassword': {
      const input = params as ApiParams<'auth.resetPassword'>;
      await accounts.resetPassword(String(input.token ?? ''), input.password);
      return { ok: true } as ApiResult<M>;
    }

    case 'auth.verifyEmail': {
      const input = params as ApiParams<'auth.verifyEmail'>;
      await accounts.verifyEmail(String(input.token ?? ''));
      return { ok: true } as ApiResult<M>;
    }

    case 'org.invitePreview':
      return (await orgs.invitePreview((params as ApiParams<'org.invitePreview'>).token)) as ApiResult<M>;

    // -- Sessiya kerak -----------------------------------------------------
    case 'auth.logout':
      await destroySession();
      return { ok: true } as ApiResult<M>;

    case 'auth.session': {
      const organizationId = context.organization?.id ?? null;
      const { expiresAt } = await rotateSession(context.user.id, organizationId);
      return (await sessionInfo(context.user, expiresAt, context.membership, context.organization)) as ApiResult<M>;
    }

    case 'auth.changePassword': {
      const input = params as ApiParams<'auth.changePassword'>;
      await accounts.changePassword(context.user, input.currentPassword, input.newPassword);
      return { ok: true } as ApiResult<M>;
    }

    case 'auth.setPassword': {
      const input = params as ApiParams<'auth.setPassword'>;
      await accounts.setInitialPassword(context.user, input.password);
      return { ok: true } as ApiResult<M>;
    }

    case 'auth.resendVerification':
      await accounts.requestEmailVerification(context.user);
      return { ok: true } as ApiResult<M>;

    case 'auth.unlinkProvider': {
      const input = params as ApiParams<'auth.unlinkProvider'>;
      await accounts.unlinkProvider(context.user, requireEnum(input.provider, AUTH_PROVIDERS, 'provider'));
      return { ok: true } as ApiResult<M>;
    }

    /**
     * Telegramni MAVJUD hisobga ulash.
     *
     * Oqim `auth.telegramStart` bilan bir xil (havola + botdagi tasdiq), lekin
     * yakunda yangi sessiya ochilmaydi: Telegram ID shu hisobga qo'shiladi.
     * Shundan keyin odam Telegram ichidagi ilovaga kirsa — o'z hisobiga
     * tushadi, yangisi yaratilmaydi.
     */
    case 'auth.telegramLink': {
      if (!telegramEnabled()) throw new AppError('VALIDATION', 'Telegram orqali kirish sozlanmagan');
      const input = params as ApiParams<'auth.telegramLink'>;
      const claim = await telegramBot.claimLogin(input.linkCode, input.pollKey);
      if (claim.status !== 'ok') return { status: claim.status } as ApiResult<M>;

      await accounts.linkProvider(context.user, claim.profile);
      // Jurnal tashkilotga bog'liq — hali hech qayerga a'zo bo'lmagan hisob
      // ham Telegramni ulashi mumkin, o'shanda yozuv qoldirilmaydi.
      if (context.organization) {
        await audit.record(
          actorOf(context.user, context.organization.id),
          'auth.linkTelegram',
          'user',
          context.user.id,
          null,
        );
      }
      return { status: 'ok' } as ApiResult<M>;
    }

    case 'org.create': {
      const input = params as ApiParams<'org.create'>;
      const created = await orgs.createOrganization(context.user.id, input.name);
      await setActiveOrganization(context.user.id, created.id);
      return { id: created.id } as ApiResult<M>;
    }

    case 'org.switch': {
      const input = params as ApiParams<'org.switch'>;
      const membership = await orgs.findMembership(context.user.id, String(input.organizationId ?? ''));
      if (!membership) throw new AppError('NOT_FOUND', 'Siz bu tashkilot a’zosi emassiz');
      if (membership.status !== 'active') throw new AppError('FORBIDDEN', 'Bu tashkilotdagi profilingiz bloklangan');

      await setActiveOrganization(context.user.id, membership.organizationId);
      return (await currentSessionInfo()) as ApiResult<M>;
    }

    case 'org.acceptInvite': {
      const input = params as ApiParams<'org.acceptInvite'>;
      const organization = await orgs.acceptInvite(input.token, context.user.id);
      await setActiveOrganization(context.user.id, organization.id);
      return (await currentSessionInfo()) as ApiResult<M>;
    }

    // -- Tashkilot kerak ---------------------------------------------------
    default:
      return handleOrgScoped(method, params, requireOrgContextOf(context), userAgent);
  }
}

/**
 * Ilova ochilgandagi boshlang'ich ma'lumot. Layout ham shuni to'g'ridan-to'g'ri
 * chaqiradi — sessiyani ikkinchi marta o'qimaslik uchun.
 *
 * Katalog va kurslar bir marta o'qiladi va balansga uzatiladi (avval ikki
 * martadan o'qilardi).
 */
export async function buildBootstrap(ctx: OrgContext): Promise<Bootstrap> {
  const organizationId = ctx.organization.id;
  const zone = process.env.APP_TIMEZONE || 'UTC';
  const today = todayIso(zone);

  const [config, cat] = await Promise.all([
    configService.getConfig(organizationId),
    catalog.getCatalog(organizationId),
  ]);
  const rates = await fx.currentRates(
    organizationId,
    cat.accounts.map((account) => account.currency),
    today,
  );
  // Qoldiqlar faqat ularni ko'rish huquqi borlarga.
  const balanceList = canViewBalances(ctx.membership)
    ? await transactions.balances(organizationId, {}, { catalog: cat, rates })
    : [];

  return {
    organization: orgs.toOrganization(ctx.organization),
    config,
    catalog: cat,
    balances: balanceList,
    rates,
    today,
    serverTimeZone: zone,
    aiEnabled: ai.aiEnabled(),
  };
}

function requireOrgContextOf(context: Context) {
  return requireOrgContext(context.session);
}

async function handleOrgScoped<M extends ApiMethod>(
  method: M,
  params: ApiParams<M>,
  ctx: ReturnType<typeof requireOrgContext>,
  _userAgent: string | undefined,
): Promise<ApiResult<M>> {
  const organizationId = ctx.organization.id;
  const actor = actorOf(ctx.user, organizationId);
  const membership = ctx.membership;

  switch (method) {
    case 'org.leave':
      await orgs.leave(organizationId, ctx.user.id);
      return { ok: true } as ApiResult<M>;

    case 'org.rename': {
      const input = params as ApiParams<'org.rename'>;
      const renamed = await orgs.rename(organizationId, input.name);
      await audit.record(actor, 'org.rename', 'organization', organizationId, input);
      return renamed as ApiResult<M>;
    }

    case 'org.members':
      return (await orgs.members(organizationId)) as ApiResult<M>;

    case 'org.invite': {
      const input = params as ApiParams<'org.invite'>;
      const result = await orgs.invite(
        ctx.organization,
        { user: ctx.user, role: ctx.role, permissions: permissionsOf(membership) },
        input,
      );
      await audit.record(actor, 'org.invite', 'invite', result.id, { email: input.email, role: input.role });
      return result as ApiResult<M>;
    }

    case 'org.cancelInvite': {
      const input = params as ApiParams<'org.cancelInvite'>;
      await orgs.cancelInvite(organizationId, input.id);
      await audit.record(actor, 'org.cancelInvite', 'invite', String(input.id), null);
      return { ok: true } as ApiResult<M>;
    }

    case 'org.updateMember': {
      const input = params as ApiParams<'org.updateMember'>;
      await orgs.updateMember(
        organizationId,
        { userId: ctx.user.id, role: ctx.role, permissions: permissionsOf(membership) },
        input,
      );
      await audit.record(actor, 'org.updateMember', 'member', input.userId, input);
      return { ok: true } as ApiResult<M>;
    }

    case 'org.removeMember': {
      const input = params as ApiParams<'org.removeMember'>;
      await orgs.removeMember(
        organizationId,
        { userId: ctx.user.id, role: ctx.role, permissions: permissionsOf(membership) },
        input.userId,
      );
      await audit.record(actor, 'org.removeMember', 'member', String(input.userId), null);
      return { ok: true } as ApiResult<M>;
    }

    case 'app.bootstrap':
      return (await buildBootstrap(ctx)) as ApiResult<M>;

    case 'tx.list':
      return (await transactions.list(
        organizationId,
        scopeToVisibleKinds(params as ApiParams<'tx.list'>, membership),
      )) as ApiResult<M>;

    case 'tx.listGrouped':
      return (await transactions.listGrouped(
        organizationId,
        scopeToVisibleKinds(params as ApiParams<'tx.listGrouped'>, membership),
      )) as ApiResult<M>;

    case 'tx.save': {
      const input = params as ApiParams<'tx.save'>;
      requireTransactionPermission(membership, input.kind, input.batchId ? 'edit' : 'create');
      const batchId = optionalId(input.batchId, 'batchId');
      if (batchId) {
        // Tahrirda MAVJUD yozuvning turi ham tekshiriladi — aks holda faqat
        // kirim huquqi bor odam chiqim yozuvini kirimga aylantirib yuborardi.
        const existingKind = await transactions.batchKind(organizationId, batchId);
        if (!existingKind) throw new AppError('NOT_FOUND', 'Tahrirlanayotgan yozuv topilmadi');
        requireTransactionPermission(membership, existingKind, 'edit');
      }
      return (await transactions.save(input, actor)) as ApiResult<M>;
    }

    case 'tx.delete': {
      const input = params as ApiParams<'tx.delete'>;
      const kind = await transactions.batchKind(organizationId, input.id);
      if (!kind) throw new AppError('NOT_FOUND', 'Yozuv topilmadi');
      requireTransactionPermission(membership, kind, 'delete');
      await transactions.remove(input.id, actor);
      return { ok: true } as ApiResult<M>;
    }

    case 'tx.balances':
      requireBalancesPermission(membership);
      return (await transactions.balances(organizationId, params as ApiParams<'tx.balances'>)) as ApiResult<M>;

    case 'tx.balanceHistory': {
      requireBalancesPermission(membership);
      const { dates } = params as ApiParams<'tx.balanceHistory'>;
      if (!Array.isArray(dates) || dates.length > 31 || dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(String(d)))) {
        throw new AppError('VALIDATION', 'Sanalar noto‘g‘ri');
      }
      // Ketma-ket — bitta ulanishda, ulanishlar soni oshib ketmasin.
      const out: Record<string, number[]> = {};
      for (const asOf of dates) {
        for (const b of await transactions.balances(organizationId, { asOf })) (out[b.accountId] ??= []).push(b.balanceMinor);
      }
      return out as ApiResult<M>;
    }

    case 'tx.accountLedger':
      // Varaqa davr boshidagi va kunlik qoldiqlarni ham beradi.
      requireBalancesPermission(membership);
      return (await transactions.accountLedger(
        organizationId,
        params as ApiParams<'tx.accountLedger'>,
        visibleKinds(membership),
      )) as ApiResult<M>;

    case 'tx.dashboard':
      return (await transactions.dashboard(organizationId, params as ApiParams<'tx.dashboard'>)) as ApiResult<M>;

    case 'tx.report':
      return (await transactions.report(organizationId, params as ApiParams<'tx.report'>)) as ApiResult<M>;

    case 'ai.summary':
      await consumeAiQuota(organizationId);
      return (await ai.summarize(organizationId, params as ApiParams<'ai.summary'>)) as ApiResult<M>;

    case 'debt.list':
      return (await debt.list(organizationId)) as ApiResult<M>;

    case 'debt.save': {
      const input = params as ApiParams<'debt.save'>;
      const result = await debt.save(organizationId, input, actor);
      await audit.record(actor, 'debt.save', 'debt', result.id, input);
      return result as ApiResult<M>;
    }

    case 'debt.delete': {
      const input = params as ApiParams<'debt.delete'>;
      const removed = await debt.remove(organizationId, String(input.id));
      await audit.record(actor, 'debt.delete', 'debt', String(input.id), removed);
      return { ok: true } as ApiResult<M>;
    }

    case 'debt.pay': {
      const input = params as ApiParams<'debt.pay'>;
      // Kassaga yozuv ochilsa — o'sha tur uchun ham huquq kerak.
      // Kassaga yozuv ochilsa — o'sha tur uchun ham huquq kerak (qarz
      // o'qilgach, hech narsa yozilishidan oldin tekshiriladi).
      const result = await debt.pay(organizationId, input, actor, (kind) =>
        requireTransactionPermission(membership, kind, 'create'),
      );
      await audit.record(actor, 'debt.pay', 'debtPayment', result.id, {
        principalMinor: input.principalMinor ?? 0,
        interestMinor: input.interestMinor ?? 0,
        penaltyMinor: input.penaltyMinor ?? 0,
      });
      return result as ApiResult<M>;
    }

    case 'debt.deletePayment': {
      const input = params as ApiParams<'debt.deletePayment'>;
      await debt.deletePayment(organizationId, String(input.id), actor);
      await audit.record(actor, 'debt.deletePayment', 'debtPayment', String(input.id), null);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.get':
      return (await catalog.getCatalog(organizationId)) as ApiResult<M>;

    case 'catalog.saveFirm': {
      const result = await catalog.saveFirm(organizationId, params as ApiParams<'catalog.saveFirm'>);
      await audit.record(actor, 'catalog.saveFirm', 'firm', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.saveAccount': {
      const result = await catalog.saveAccount(organizationId, params as ApiParams<'catalog.saveAccount'>);
      await audit.record(actor, 'catalog.saveAccount', 'account', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.savePoint': {
      const result = await catalog.savePoint(organizationId, params as ApiParams<'catalog.savePoint'>);
      await audit.record(actor, 'catalog.savePoint', 'point', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.saveCategory': {
      const result = await catalog.saveCategory(organizationId, params as ApiParams<'catalog.saveCategory'>);
      await audit.record(actor, 'catalog.saveCategory', 'category', result.id, params);
      return result as ApiResult<M>;
    }

    case 'catalog.deleteFirm': {
      const input = params as ApiParams<'catalog.deleteFirm'>;
      const removed = await catalog.deleteFirm(organizationId, input.id);
      await audit.record(actor, 'catalog.deleteFirm', 'firm', input.id, removed);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.deleteAccount': {
      const input = params as ApiParams<'catalog.deleteAccount'>;
      const removed = await catalog.deleteAccount(organizationId, input.id);
      await audit.record(actor, 'catalog.deleteAccount', 'account', input.id, removed);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.deletePoint': {
      const input = params as ApiParams<'catalog.deletePoint'>;
      const removed = await catalog.deletePoint(organizationId, input.id);
      await audit.record(actor, 'catalog.deletePoint', 'point', input.id, removed);
      return { ok: true } as ApiResult<M>;
    }

    case 'catalog.deleteCategory': {
      const input = params as ApiParams<'catalog.deleteCategory'>;
      const removed = await catalog.deleteCategory(organizationId, input.id);
      await audit.record(actor, 'catalog.deleteCategory', 'category', input.id, removed);
      return { ok: true } as ApiResult<M>;
    }

    case 'config.get':
      return (await configService.getConfig(organizationId)) as ApiResult<M>;

    case 'config.save': {
      const patch = params as ApiParams<'config.save'>;
      // Yozuvlarning `baseAmountMinor` va kursi eski hisobot valyutasida
      // saqlangan: valyuta almashsa butun tarix noto'g'ri bo'lib qoladi.
      if (patch.baseCurrency !== undefined) {
        const current = await configService.getConfig(organizationId);
        const next = String(patch.baseCurrency).trim().toUpperCase();
        if (next !== current.baseCurrency.toUpperCase() && (await transactions.hasAny(organizationId))) {
          throw new AppError(
            'VALIDATION',
            'Yozuvlar bor paytda hisobot valyutasini o‘zgartirib bo‘lmaydi — eski yozuvlarning ekvivalenti eski valyutada saqlangan.',
            'baseCurrency',
          );
        }
      }
      const saved = await configService.saveConfig(organizationId, patch);
      // Hisobot valyutasi yoki kurs manbasi o'zgargan bo'lishi mumkin.
      fx.invalidateRates(organizationId);
      // Tashkilot nomi sozlamalarda ham, `organizations` jadvalida ham bir xil turishi kerak.
      if ((params as ApiParams<'config.save'>).organizationName !== undefined) {
        await orgs.rename(organizationId, saved.organizationName);
      }
      await audit.record(actor, 'config.save', 'config', organizationId, params);
      return saved as ApiResult<M>;
    }

    case 'fx.rate': {
      const input = params as ApiParams<'fx.rate'>;
      return (await fx.getRate(organizationId, input.date, input.currency)) as ApiResult<M>;
    }

    case 'fx.setManual': {
      const input = params as ApiParams<'fx.setManual'>;
      const result = await fx.setManualRate(organizationId, input.date, input.currency, input.rate);
      await audit.record(actor, 'fx.setManual', 'fx', `${input.currency}:${input.date}`, input);
      return result as ApiResult<M>;
    }

    case 'payroll.employees':
      return (await payroll.listEmployees(organizationId)) as ApiResult<M>;

    case 'payroll.saveEmployee': {
      const input = params as ApiParams<'payroll.saveEmployee'>;
      const saved = await payroll.saveEmployee(organizationId, input);
      await audit.record(actor, 'payroll.saveEmployee', 'employee', saved.id, { name: saved.name });
      return saved as ApiResult<M>;
    }

    case 'payroll.deleteEmployee': {
      const input = params as ApiParams<'payroll.deleteEmployee'>;
      await payroll.deleteEmployee(organizationId, input.id);
      await audit.record(actor, 'payroll.deleteEmployee', 'employee', String(input.id), null);
      return { ok: true } as ApiResult<M>;
    }

    case 'payroll.deductionTypes':
      return (await payroll.listDeductionTypes(organizationId)) as ApiResult<M>;

    case 'payroll.saveDeductionType': {
      const input = params as ApiParams<'payroll.saveDeductionType'>;
      const saved = await payroll.saveDeductionType(organizationId, input);
      await audit.record(actor, 'payroll.saveDeductionType', 'deductionType', saved.id, { name: saved.name });
      return saved as ApiResult<M>;
    }

    case 'payroll.deleteDeductionType': {
      const input = params as ApiParams<'payroll.deleteDeductionType'>;
      await payroll.deleteDeductionType(organizationId, input.id);
      await audit.record(actor, 'payroll.deleteDeductionType', 'deductionType', String(input.id), null);
      return { ok: true } as ApiResult<M>;
    }

    case 'payroll.list':
      return (await payroll.listPayrolls(organizationId)) as ApiResult<M>;

    case 'payroll.get':
      return (await payroll.getPayroll(organizationId, (params as ApiParams<'payroll.get'>).id)) as ApiResult<M>;

    case 'payroll.create': {
      const input = params as ApiParams<'payroll.create'>;
      const created = await payroll.createPayroll(organizationId, input.period, actor);
      await audit.record(actor, 'payroll.create', 'payroll', created.id, { period: created.period });
      return created as ApiResult<M>;
    }

    case 'payroll.setStatus': {
      const input = params as ApiParams<'payroll.setStatus'>;
      const updated = await payroll.setStatus(organizationId, input.id, input.status, actor);
      await audit.record(actor, 'payroll.setStatus', 'payroll', updated.id, { status: updated.status });
      return updated as ApiResult<M>;
    }

    case 'payroll.delete': {
      const input = params as ApiParams<'payroll.delete'>;
      await payroll.deletePayroll(organizationId, input.id);
      await audit.record(actor, 'payroll.delete', 'payroll', String(input.id), null);
      return { ok: true } as ApiResult<M>;
    }

    case 'payroll.saveLine':
      return (await payroll.saveLine(organizationId, params as ApiParams<'payroll.saveLine'>, actor)) as ApiResult<M>;

    case 'payroll.addLine': {
      const input = params as ApiParams<'payroll.addLine'>;
      return (await payroll.addLine(organizationId, input.payrollId, input.employeeId)) as ApiResult<M>;
    }

    case 'payroll.removeLine': {
      const input = params as ApiParams<'payroll.removeLine'>;
      return (await payroll.removeLine(organizationId, input.lineId)) as ApiResult<M>;
    }

    case 'payroll.pay': {
      const input = params as ApiParams<'payroll.pay'>;
      // Kassada chiqim ochiladi — uning uchun ham huquq kerak.
      if (input.postExpense) requirePermission(membership, 'expense', 'create');
      const updated = await payroll.pay(organizationId, input, actor);
      await audit.record(actor, 'payroll.pay', 'payrollPayment', input.lineId, { amountMinor: input.amountMinor });
      return updated as ApiResult<M>;
    }

    case 'payroll.deletePayment': {
      const input = params as ApiParams<'payroll.deletePayment'>;
      const updated = await payroll.deletePayment(organizationId, input.id, actor);
      await audit.record(actor, 'payroll.deletePayment', 'payrollPayment', String(input.id), null);
      return updated as ApiResult<M>;
    }

    case 'import.template':
      return (await importer.template(
        organizationId,
        params as ApiParams<'import.template'>,
      )) as ApiResult<M>;

    case 'import.preview': {
      const input = params as ApiParams<'import.preview'>;
      requireImportPermission(membership, input.kind);
      return (await importer.preview(organizationId, input)) as ApiResult<M>;
    }

    case 'import.apply': {
      const input = params as ApiParams<'import.apply'>;
      requireImportPermission(membership, input.kind);
      const result = await importer.apply(organizationId, input, actor);
      await audit.record(actor, 'import.apply', 'import', input.kind, {
        file: input.fileName,
        created: result.created,
        imported: result.imported,
      });
      return result as ApiResult<M>;
    }

    case 'audit.list': {
      const input = params as ApiParams<'audit.list'>;
      return (await audit.list(organizationId, input.offset, input.limit)) as ApiResult<M>;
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
    // Ochiq metodlar kontekstga umuman tegmaydi.
    let context: Context | null = null;

    if (guard.kind !== 'public') {
      const session = await readSession();
      if (!session) throw new AppError('UNAUTHENTICATED', 'Tizimga kiring');
      context = {
        session,
        user: session.user,
        organization: session.organization,
        membership: session.membership,
      };

      if (guard.kind === 'organization' || guard.kind === 'permission') {
        // Tashkilot ochilmagan bo'lsa metod umuman bajarilmaydi.
        requireOrgContext(session);
      }
      if (guard.kind === 'permission') {
        requirePermission(session.membership, guard.resource, guard.action);
      }
    }

    const data = await handle(method, (params ?? {}) as ApiParams<typeof method>, context as Context, userAgent);
    return { ok: true, data };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error: error.toRpcError() };
    console.error('RPC error:', error);
    // Ichki xatolar tafsiloti klientga chiqmaydi.
    return { ok: false, error: { code: 'INTERNAL', message: 'Serverda kutilmagan xatolik yuz berdi' } };
  }
}
