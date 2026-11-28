'use client';

/**
 * Telegram / mobil qobiq — faqat `html[data-tg-app]` da ko'rinadi.
 * Desktopda CSS bilan yashiriladi, DOMda qoladi lekin joy egallamaydi.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApp, useTheme } from './providers';
import { Icon } from './icons';
import { UserMenu } from './app-topbar';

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
    href: '/transactions',
    label: 'Tranzaksiyalar',
    shortLabel: 'Pul',
    icon: '⇄',
    visible: (a) => a('income', 'view') || a('expense', 'view') || a('transfer', 'view'),
  },
  { href: '/accounts', label: 'Hisoblar', shortLabel: 'Hisob', icon: '▭', visible: (a) => a('catalog', 'view') },
  { href: '/reports', label: 'Hisobot', shortLabel: 'Hisobot', icon: '▦', visible: (a) => a('dashboard', 'view') },
  { href: '/payroll', label: 'Oylik', shortLabel: 'Oylik', icon: '◐', visible: (a) => a('payroll', 'view') },
  { href: '/debts', label: 'Qarzlar', shortLabel: 'Qarz', icon: '♡', visible: (a) => a('debt', 'view') },
  { href: '/settings', label: 'Profil', shortLabel: 'Profil', icon: '⚙', visible: () => true },
];

/**
 * Telefon (brauzer ham, Telegram mini ilova ham) uchun yuqori sarlavha:
 * salomlashish va tashkilot, o'ngda mavzu, sozlamalar va profil menyusi.
 * Ikkala muhitda bir xil — foydalanuvchi qayerdan ochsa ham bir xil ko'radi.
 */
export function TelegramMobileHeader() {
  const { user, organization } = useApp();
  const { toggle } = useTheme();
  const firstName = user.displayName.trim().split(/\s+/)[0] ?? user.displayName;

  return (
    <header className="tg-mobile-header" aria-label="Sarlavha">
      <div className="tg-mobile-header__text">
        <strong className="tg-mobile-header__title">Xayrli kun, {firstName}! 👋</strong>
        <span className="tg-mobile-header__subtitle">{organization.name}</span>
      </div>
      <div className="tg-mobile-header__actions">
        <button type="button" className="topbar__icon" title="Mavzuni almashtirish" onClick={toggle}>
          <span className="theme-icon theme-icon--light">
            <Icon name="moon" size={20} />
          </span>
          <span className="theme-icon theme-icon--dark">
            <Icon name="sun" size={20} />
          </span>
        </button>
        <Link className="topbar__icon" href="/settings" title="Sozlamalar">
          <Icon name="settings" size={20} />
        </Link>
        <UserMenu />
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
