'use client';

/**
 * Chap yon panel — ilovaning asosiy qobig'i.
 *
 * Yuqoridagi gorizontal menyu o'rniga: dashboard keng va zich bo'lgani uchun
 * navigatsiya vertikalda kamroq joy oladi va ekran balandligi bo'ylab tarqaladi.
 * Tor ekranda (≤900px) panel yuqoridagi tasmaga aylanadi — CSS bilan, JS'siz.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApp, useTheme } from './providers';
import { IconButton } from './ui';
import { Icon } from './icons';
import type { IconName } from './icons';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  visible(allowed: ReturnType<typeof useApp>['allowed']): boolean;
}

const NAV: NavItem[] = [
  { href: '/dashboard', icon: 'dashboard', label: 'Dashboard', visible: (allowed) => allowed('dashboard', 'view') },
  {
    href: '/transactions',
    icon: 'transactions',
    label: 'Tranzaksiyalar',
    visible: (allowed) => allowed('income', 'view') || allowed('expense', 'view') || allowed('transfer', 'view'),
  },
  { href: '/accounts', icon: 'wallet', label: 'Hisoblar', visible: (allowed) => allowed('catalog', 'view') },
  { href: '/reports', icon: 'chart', label: 'Hisobotlar', visible: (allowed) => allowed('dashboard', 'view') },
  { href: '/payroll', icon: 'users', label: 'Oylik', visible: (allowed) => allowed('payroll', 'view') },
  { href: '/debts', icon: 'landmark', label: 'Qarzlar', visible: (allowed) => allowed('debt', 'view') },
  {
    href: '/settings',
    icon: 'settings',
    label: 'Sozlamalar',
    // Sozlamalar sahifasi har doim ochiq: unda shaxsiy profil bo'limi ham bor.
    visible: () => true,
  },
];

/**
 * Tashkilot almashtirgichi.
 *
 * Almashtirish serverdagi sessiyani o'zgartiradi va sahifa qaytadan
 * yuklanadi — bir tashkilot ma'lumoti ikkinchisining ekranida qolib
 * ketmasligi uchun ataylab shunday.
 */
function OrganizationSwitcher() {
  const { organization, memberships, switchOrganization } = useApp();
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      if (host.current && !host.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const others = memberships.filter((item) => item.organization.id !== organization.id);

  return (
    <div className="org-switcher" ref={host}>
      <button
        className="org-switcher__trigger sidebar__brand"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="sidebar__logo" aria-hidden="true">
          {organization.name.trim().charAt(0).toUpperCase() || 'M'}
        </span>
        <span className="sidebar__brand-text">
          <strong className="sidebar__org">{organization.name}</strong>
        </span>
        <span className="org-switcher__caret" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </button>

      {open ? (
        <div className="org-switcher__menu" role="menu">
          {others.length > 0 ? (
            <>
              <p className="org-switcher__label">Tashkilotlar</p>
              {others.map((item) => (
                <button
                  key={item.organization.id}
                  className="org-switcher__item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    void switchOrganization(item.organization.id);
                  }}
                >
                  {item.organization.name}
                </button>
              ))}
              <div className="org-switcher__sep" />
            </>
          ) : null}
          <Link className="org-switcher__item" href="/organization/new" role="menuitem" onClick={() => setOpen(false)}>
            + Yangi tashkilot
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Valyuta kursi kartasi. Faqat hisobot valyutasidan boshqa valyuta
 * ishlatilayotgan bo'lsagina ko'rsatiladi — aks holda aytadigan gapi yo'q.
 */
function RateCard() {
  const { rates, baseCurrency, config } = useApp();

  const others = Object.entries(rates)
    .filter(([currency]) => currency !== baseCurrency)
    .sort(([a], [b]) => a.localeCompare(b));

  if (others.length === 0) return null;

  return (
    <div className="sidebar__rates">
      <span className="sidebar__rates-title">
        Kurs · {config.fxProvider === 'cbu.uz' ? 'CBU' : "qo'lda"}
      </span>
      {others.map(([currency, rate]) => (
        <span className="sidebar__rate" key={currency}>
          1 {currency} = {rate.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} {baseCurrency}
        </span>
      ))}
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = (parts[0]?.charAt(0) ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '');
  return letters.toUpperCase() || '?';
}

export function AppSidebar() {
  const { user, allowed, logout } = useApp();
  const { toggle } = useTheme();
  const pathname = usePathname();

  return (
    <aside className="sidebar">
      <OrganizationSwitcher />

      <nav className="sidebar__nav">
        {NAV.filter((item) => item.visible(allowed)).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`sidebar__link${pathname.startsWith(item.href) ? ' sidebar__link--active' : ''}`}
            aria-current={pathname.startsWith(item.href) ? 'page' : undefined}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>

      <div className="sidebar__foot">
        <RateCard />
        <div className="sidebar__user">
          <span className="sidebar__avatar" aria-hidden="true">
            {initials(user.displayName)}
          </span>
          <span className="sidebar__user-name" title={user.displayName}>
            {user.displayName}
          </span>
          <IconButton label="Mavzuni almashtirish" icon="◐" onClick={toggle} />
          <button className="icon-button" type="button" title="Chiqish" aria-label="Chiqish" onClick={() => void logout()}>
            <Icon name="logout" size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
}
