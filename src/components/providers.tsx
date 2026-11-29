'use client';

/**
 * Ilova konteksti: sessiya, katalog, sozlamalar, balanslar va toast'lar.
 *
 * MUHIM: rol va ruxsatlar brauzerda saqlanmaydi — ular har safar serverdan
 * keladi va faqat UI'ni chizish uchun ishlatiladi. Haqiqiy tekshiruv serverda.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { call, errorMessage, setUnauthorizedHandler } from '@/lib/api';
import { can } from '@/shared/permissions';
import type { Action, Resource } from '@/shared/types';
import type {
  Account,
  AccountBalance,
  AppConfig,
  Catalog,
  Category,
  Firm,
  Membership,
  Organization,
  Permissions,
  Point,
  PublicUser,
  Role,
} from '@/shared/types';
import type { Bootstrap, SessionInfo } from '@/shared/api';

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

interface ToastContextValue {
  toast(message: string, kind?: ToastKind): void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast faqat ToastProvider ichida ishlaydi');
  return context;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = nextId.current++;
    setItems((current) => [...current, { id, message, kind }]);
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-host" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast toast--${item.kind}`}>
            <span className="toast__dot" />
            <span>{item.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Ilova holati
// ---------------------------------------------------------------------------

interface AppContextValue {
  user: PublicUser;
  permissions: Permissions;
  /** Hozir ochilgan tashkilot. */
  organization: Organization;
  /** Shu tashkilotdagi rol. */
  role: Role;
  /** Foydalanuvchi a'zo bo'lgan barcha tashkilotlar — almashtirgich uchun. */
  memberships: Membership[];
  config: AppConfig;
  catalog: Catalog;
  balances: AccountBalance[];
  rates: Record<string, number>;
  today: string;
  /** `GEMINI_API_KEY` sozlanganmi — AI tugmasi shunga qarab ko'rsatiladi. */
  aiEnabled: boolean;
  allowed(resource: Resource, action: Action): boolean;
  baseCurrency: string;
  refreshBalances(asOf?: string | null): Promise<void>;
  refreshCatalog(): Promise<void>;
  reloadAll(): Promise<void>;
  refreshSession(): Promise<void>;
  switchOrganization(organizationId: string): Promise<void>;
  logout(): Promise<void>;
  accountById(id: string | null | undefined): Account | null;
  pointById(id: string | null | undefined): Point | null;
  categoryById(id: string | null | undefined): Category | null;
  firmById(id: string | null | undefined): Firm | null;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp faqat AppProvider ichida ishlaydi');
  return context;
}

export function AppProvider({
  session,
  bootstrap,
  children,
}: {
  session: SessionInfo;
  bootstrap: Bootstrap;
  children: ReactNode;
}) {
  const router = useRouter();
  const { toast } = useToast();

  const [state, setState] = useState({
    user: session.user,
    permissions: session.permissions,
    // Layout tashkilotsiz holatda bu komponentni umuman chizmaydi.
    organization: session.organization ?? bootstrap.organization,
    role: (session.role ?? 'viewer') as Role,
    memberships: session.memberships,
    config: bootstrap.config,
    catalog: bootstrap.catalog,
    balances: bootstrap.balances,
    rates: bootstrap.rates,
    today: bootstrap.today,
    // Server sozlamasi — sessiya davomida o'zgarmaydi.
    aiEnabled: bootstrap.aiEnabled,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      router.replace('/login');
    });
    return () => setUnauthorizedHandler(null);
  }, [router]);

  const refreshBalances = useCallback(
    async (asOf?: string | null) => {
      try {
        const balances = await call('tx.balances', { asOf: asOf ?? null });
        setState((current) => ({ ...current, balances }));
      } catch (error) {
        toast(errorMessage(error), 'error');
      }
    },
    [toast],
  );

  const refreshCatalog = useCallback(async () => {
    const catalog = await call('catalog.get', {});
    setState((current) => ({ ...current, catalog }));
  }, []);

  const reloadAll = useCallback(async () => {
    const next = await call('app.bootstrap', {});
    setState((current) => ({
      ...current,
      organization: next.organization,
      config: next.config,
      catalog: next.catalog,
      balances: next.balances,
      rates: next.rates,
      today: next.today,
      aiEnabled: next.aiEnabled,
    }));
  }, []);

  /** Rol/huquq yoki tashkilotlar ro'yxati o'zgargach chaqiriladi. */
  const refreshSession = useCallback(async () => {
    const next = await call('auth.session', {});
    setState((current) => ({
      ...current,
      user: next.user,
      permissions: next.permissions,
      role: (next.role ?? current.role) as Role,
      memberships: next.memberships,
      ...(next.organization ? { organization: next.organization } : {}),
    }));
  }, []);

  /**
   * Tashkilotni almashtirish. Server sessiyadagi ochiq tashkilotni
   * o'zgartiradi, so'ng sahifa qaytadan yuklanadi — barcha ma'lumot yangi
   * tashkilotniki bo'ladi va eskisidan hech narsa qolmaydi.
   */
  const switchOrganization = useCallback(
    async (organizationId: string) => {
      try {
        await call('org.switch', { organizationId });
        router.replace('/transactions');
        router.refresh();
      } catch (error) {
        toast(errorMessage(error), 'error');
      }
    },
    [router, toast],
  );

  const logout = useCallback(async () => {
    // Telegram ichida chiqilgan bo'lsa — login sahifasi qayta avtomatik kirmasin.
    if (document.documentElement.dataset.tgApp) {
      try {
        window.sessionStorage.setItem('moliya.tgLoggedOut', '1');
      } catch {
        // e'tiborsiz
      }
    }
    try {
      await call('auth.logout', {});
    } catch {
      // Server javob bermasa ham login sahifasiga qaytamiz.
    }
    router.replace('/login');
    router.refresh();
  }, [router]);

  const value = useMemo<AppContextValue>(() => {
    const findIn = <T extends { id: string }>(items: readonly T[], id: string | null | undefined): T | null =>
      id ? (items.find((item) => item.id === id) ?? null) : null;

    return {
      ...state,
      allowed: (resource, action) => can(state.permissions, resource, action),
      baseCurrency: state.config.baseCurrency,
      refreshBalances,
      refreshCatalog,
      reloadAll,
      refreshSession,
      switchOrganization,
      logout,
      accountById: (id) => findIn(state.catalog.accounts, id),
      pointById: (id) => findIn(state.catalog.points, id),
      categoryById: (id) => findIn(state.catalog.categories, id),
      firmById: (id) => findIn(state.catalog.firms, id),
    };
  }, [state, refreshBalances, refreshCatalog, reloadAll, refreshSession, switchOrganization, logout]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// ---------------------------------------------------------------------------
// Mavzu (yorug'/qorong'i)
// ---------------------------------------------------------------------------

const THEME_KEY = 'moliya.theme';

export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(THEME_KEY);
      if (stored === 'light' || stored === 'dark') setTheme(stored);
    } catch {
      // localStorage bloklangan bo'lishi mumkin.
    }
  }, []);

  const toggle = useCallback(() => {
    const current =
      document.documentElement.dataset.theme ??
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // e'tiborsiz
    }
  }, []);

  return { theme, toggle };
}
