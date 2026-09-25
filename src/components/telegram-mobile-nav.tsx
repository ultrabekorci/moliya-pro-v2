'use client';

/**
 * Telegram / mobil qobiq — faqat `html[data-tg-app]` da ko'rinadi.
 * Desktopda CSS bilan yashiriladi, DOMda qoladi lekin joy egallamaydi.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApp } from './providers';

interface MobileNavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: string;
  visible: (allowed: ReturnType<typeof useApp>['allowed']) => boolean;
}

const MOBILE_NAV: MobileNavItem[] = [
  { href: '/dashboard', label: 'Asosiy', shortLabel: 'Asosiy', icon: '◉', visible: (a) => a('dashboard', 'view') },
  {
    href: '/tranzaksiyalar',
    label: 'Tranzaksiyalar',
    shortLabel: 'Pul',
    icon: '⇄',
    visible: (a) => a('income', 'view') || a('expense', 'view') || a('transfer', 'view'),
  },
  { href: '/hisoblar', label: 'Hisoblar', shortLabel: 'Hisob', icon: '▭', visible: (a) => a('catalog', 'view') },
  { href: '/hisobotlar', label: 'Hisobot', shortLabel: 'Hisobot', icon: '▦', visible: (a) => a('dashboard', 'view') },
  { href: '/oylik', label: 'Oylik', shortLabel: 'Oylik', icon: '◐', visible: (a) => a('payroll', 'view') },
  { href: '/qarzlar', label: 'Qarzlar', shortLabel: 'Qarz', icon: '♡', visible: (a) => a('debt', 'view') },
  { href: '/sozlamalar', label: 'Profil', shortLabel: 'Profil', icon: '⚙', visible: () => true },
];

export function TelegramMobileHeader() {
  const { user, organization } = useApp();
  const initial = (user.displayName.trim()[0] ?? 'U').toUpperCase();
  const firstName = user.displayName.trim().split(/\s+/)[0] ?? user.displayName;

  return (
    <header className="tg-mobile-header" aria-label="Sarlavha">
      <div className="tg-mobile-header__text">
        <strong className="tg-mobile-header__title">Xayrli kun, {firstName}! 👋</strong>
        <span className="tg-mobile-header__subtitle">{organization.name}</span>
      </div>
      <div className="tg-mobile-header__avatar" aria-hidden="true">
        {initial}
      </div>
    </header>
  );
}

export function TelegramBottomNav() {
  const { allowed } = useApp();
  const pathname = usePathname();
  const items = MOBILE_NAV.filter((item) => item.visible(allowed));

  return (
    <nav className="tg-bottom-nav" aria-label="Pastki menyu">
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + '/');
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`tg-bottom-nav__item${active ? ' tg-bottom-nav__item--active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <span className="tg-bottom-nav__icon" aria-hidden="true">
              {item.icon}
            </span>
            <span className="tg-bottom-nav__label">{item.shortLabel}</span>
          </Link>
        );
      })}
    </nav>
  );
}
