'use client';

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
    visible: (allowed) =>
      allowed('catalog', 'view') || allowed('users', 'view') || allowed('config', 'view') || allowed('audit', 'view'),
  },
];

export function AppHeader() {
  const { user, allowed, config, logout } = useApp();
  const { toggle } = useTheme();
  const pathname = usePathname();

  return (
    <header className="header">
      <div className="header__brand">
        <span className="header__logo" aria-hidden="true">
          ₴
        </span>
        <span className="header__title">{config.organizationName}</span>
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
