'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApp, useTheme } from './providers';
import { Button, IconButton } from './ui';

interface NavItem {
  href: string;
  label: string;
  visible(allowed: ReturnType<typeof useApp>['allowed']): boolean;
}

const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', visible: (allowed) => allowed('dashboard', 'view') },
  {
    href: '/yozuvlar',
    label: 'Yozuvlar',
    visible: (allowed) => allowed('income', 'view') || allowed('expense', 'view') || allowed('transfer', 'view'),
  },
  {
    href: '/sozlamalar',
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
        className="org-switcher__trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="header__title">{organization.name}</span>
        <span className="org-switcher__caret" aria-hidden="true">
          ▾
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
          <Link className="org-switcher__item" href="/tashkilot/yangi" role="menuitem" onClick={() => setOpen(false)}>
            + Yangi tashkilot
          </Link>
        </div>
      ) : null}
    </div>
  );
}

export function AppHeader() {
  const { user, allowed, logout } = useApp();
  const { toggle } = useTheme();
  const pathname = usePathname();

  return (
    <header className="header">
      <div className="header__brand">
        <span className="header__logo" aria-hidden="true">
          ₴
        </span>
        <OrganizationSwitcher />
      </div>

      <nav className="nav">
        {NAV.filter((item) => item.visible(allowed)).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`nav__item${pathname.startsWith(item.href) ? ' nav__item--active' : ''}`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="header__right">
        <IconButton label="Mavzuni almashtirish" icon="◐" onClick={toggle} />
        <span className="header__user">{user.displayName}</span>
        <Button size="small" onClick={() => void logout()}>
          Chiqish
        </Button>
      </div>
    </header>
  );
}
