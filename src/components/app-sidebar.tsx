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
import { useApp } from './providers';
import { Icon } from './icons';
import type { IconName } from './icons';

export interface NavItem {
  href: string;
  /** Menyudagi bo'lim sarlavhasi. */
  group: string;
  label: string;
  icon: IconName;
  visible(allowed: ReturnType<typeof useApp>['allowed']): boolean;
}

export const NAV: NavItem[] = [
  { href: '/dashboard', group: 'Asosiy', icon: 'dashboard', label: 'Dashboard', visible: (allowed) => allowed('dashboard', 'view') },
  {
    href: '/transactions', group: 'Asosiy',
    icon: 'transactions',
    label: 'Tranzaksiyalar',
    visible: (allowed) => allowed('income', 'view') || allowed('expense', 'view') || allowed('transfer', 'view'),
  },
  { href: '/accounts', group: 'Asosiy', icon: 'wallet', label: 'Hisoblar', visible: (allowed) => allowed('catalog', 'view') },
  { href: '/reports', group: 'Tahlil', icon: 'chart', label: 'Hisobotlar', visible: (allowed) => allowed('dashboard', 'view') },
  { href: '/payroll', group: 'Boshqaruv', icon: 'users', label: 'Oylik', visible: (allowed) => allowed('payroll', 'view') },
  { href: '/debts', group: 'Boshqaruv', icon: 'landmark', label: 'Qarzlar', visible: (allowed) => allowed('debt', 'view') },
  {
    href: '/settings', group: 'Tizim',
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

/** Yon menyuni yig'ish/ochish — holat brauzerda eslab qolinadi. */
function toggleSidebar(): void {
  const root = document.documentElement;
  const next = root.dataset.sidebar === 'collapsed' ? 'open' : 'collapsed';
  root.dataset.sidebar = next;
  try {
    window.localStorage.setItem('moliya.sidebar', next);
  } catch {
    // e'tiborsiz
  }
}

export function AppSidebar() {
  const { allowed } = useApp();
  const pathname = usePathname();

  // Bandlar o'z bo'limlari ostida, NAV dagi tartibda.
  const groups: [string, NavItem[]][] = [];
  for (const item of NAV.filter((entry) => entry.visible(allowed))) {
    const last = groups[groups.length - 1];
    if (last && last[0] === item.group) last[1].push(item);
    else groups.push([item.group, [item]]);
  }

  return (
    <aside className="sidebar">
      <div className="sidebar__app">
        <span className="sidebar__app-logo" aria-hidden="true">
          <Icon name="wallet" size={18} />
        </span>
        <strong className="sidebar__app-name">Moliya Pro</strong>
        <span className="sidebar__app-tag">v2</span>
      </div>
      <OrganizationSwitcher />

      <nav className="sidebar__nav">
        {groups.map(([group, items]) => (
          <div className="sidebar__group" key={group}>
            <span className="sidebar__group-label">{group}</span>
            {items.map((item) => {
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  className={`sidebar__link${active ? ' sidebar__link--active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon name={item.icon} />
                  <span className="sidebar__label">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar__foot">
        <RateCard />
        <button type="button" className="sidebar__collapse" onClick={toggleSidebar} title="Menyuni yig‘ish">
          <Icon name="panel" size={18} />
          <span className="sidebar__label">Menyuni yig‘ish</span>
        </button>
      </div>
    </aside>
  );
}
