'use client';

/**
 * Telefon uchun pastki menyu — "liquid glass" kapsula.
 *
 * Doim 5 ta joy: ikkita asosiy sahifa · o'rtada ajralib turuvchi «+» ·
 * yana bitta sahifa · «Menyu». Sig'maganlari «Menyu» bosilganda pastdan
 * chiqadigan panelda. «+» — yangi yozuv (kirim, chiqim, o'tkazma).
 * Faqat tor ekranda va Telegram ichida ko'rinadi (CSS).
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useApp, useTheme } from './providers';
import { NAV } from './app-sidebar';
import { Icon } from './icons';
import type { IconName } from './icons';
import type { TransactionKind } from '@/shared/types';

/** Pastki qatorda doim turadigan sahifalar (ruxsat bo'lsa). */
const PRIMARY = ['/dashboard', '/transactions', '/accounts'];

/** Kapsulaga sig'adigan qisqa nomlar. */
const SHORT: Record<string, string> = {
  '/dashboard': 'Asosiy',
  '/transactions': 'Yozuvlar',
  '/accounts': 'Hisoblar',
  '/reports': 'Hisobot',
  '/payroll': 'Oylik',
  '/debts': 'Qarzlar',
  '/settings': 'Sozlama',
};

const NEW_ACTIONS: { kind: TransactionKind; label: string; icon: IconName; tone: string }[] = [
  { kind: 'income', label: 'Kirim', icon: 'arrowDown', tone: 'income' },
  { kind: 'expense', label: 'Chiqim', icon: 'arrowUp', tone: 'expense' },
  { kind: 'transfer', label: 'O‘tkazma', icon: 'transactions', tone: 'transfer' },
];

type Sheet = 'menu' | 'new' | null;

export function MobileDock() {
  const { allowed, logout, user } = useApp();
  const { toggle } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheet>(null);

  // Sahifa almashganda panel yopiladi.
  useEffect(() => setSheet(null), [pathname]);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSheet(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheet]);

  const visible = NAV.filter((item) => item.visible(allowed));
  const primary = PRIMARY.map((href) => visible.find((item) => item.href === href)).filter(
    (item): item is (typeof visible)[number] => Boolean(item),
  );
  // Asosiy sahifalardan birortasiga ruxsat bo'lmasa, bo'sh joyni keyingisi egallaydi.
  const slots = [...primary, ...visible.filter((item) => !PRIMARY.includes(item.href))].slice(0, 3);
  const rest = visible.filter((item) => !slots.includes(item));
  const [left1, left2, right1] = slots;
  const actions = NEW_ACTIONS.filter((action) => allowed(action.kind, 'create'));

  const isActive = (href: string): boolean => pathname === href || pathname.startsWith(`${href}/`);
  const menuActive = rest.some((item) => isActive(item.href));

  const tab = (item: (typeof visible)[number] | undefined) =>
    item ? (
      <Link
        href={item.href}
        className={`dock__tab${isActive(item.href) ? ' dock__tab--active' : ''}`}
        aria-current={isActive(item.href) ? 'page' : undefined}
      >
        <Icon name={item.icon} size={22} />
        <span className="dock__label">{SHORT[item.href] ?? item.label}</span>
      </Link>
    ) : (
      <span className="dock__tab dock__tab--empty" />
    );

  return (
    <>
      {sheet ? <div className="dock-backdrop" onClick={() => setSheet(null)} /> : null}

      {sheet === 'menu' ? (
        <div className="dock-sheet" role="dialog" aria-label="Menyu">
          <span className="dock-sheet__grip" aria-hidden="true" />
          <div className="dock-sheet__grid">
            {rest.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`dock-sheet__item${isActive(item.href) ? ' dock-sheet__item--active' : ''}`}
              >
                <span className="dock-sheet__icon">
                  <Icon name={item.icon} size={22} />
                </span>
                {item.label}
              </Link>
            ))}
            <button type="button" className="dock-sheet__item" onClick={toggle}>
              <span className="dock-sheet__icon">
                <Icon name="theme" size={22} />
              </span>
              Mavzu
            </button>
          </div>
          <button
            type="button"
            className="dock-sheet__logout"
            onClick={() => {
              setSheet(null);
              void logout();
            }}
          >
            <Icon name="logout" size={18} />
            Chiqish · {user.displayName}
          </button>
        </div>
      ) : null}

      {sheet === 'new' ? (
        <div className="dock-sheet dock-sheet--new" role="dialog" aria-label="Yangi yozuv">
          <span className="dock-sheet__grip" aria-hidden="true" />
          <p className="dock-sheet__title">Yangi yozuv</p>
          <div className="dock-sheet__actions">
            {actions.map((action) => (
              <button
                key={action.kind}
                type="button"
                className={`dock-action dock-action--${action.tone}`}
                onClick={() => {
                  setSheet(null);
                  router.push(`/transactions?new=${action.kind}`);
                }}
              >
                <span className="dock-action__icon">
                  <Icon name={action.icon} size={22} />
                </span>
                {action.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <nav className="dock" aria-label="Pastki menyu">
        {tab(left1)}
        {tab(left2)}
        {actions.length > 0 ? (
          <button
            type="button"
            className={`dock__plus${sheet === 'new' ? ' dock__plus--open' : ''}`}
            aria-label="Yangi yozuv"
            aria-expanded={sheet === 'new'}
            onClick={() => setSheet((current) => (current === 'new' ? null : 'new'))}
          >
            <Icon name="plus" size={26} />
          </button>
        ) : (
          <span className="dock__tab dock__tab--empty" />
        )}
        {tab(right1)}
        <button
          type="button"
          className={`dock__tab${menuActive || sheet === 'menu' ? ' dock__tab--active' : ''}`}
          aria-expanded={sheet === 'menu'}
          onClick={() => setSheet((current) => (current === 'menu' ? null : 'menu'))}
        >
          <Icon name="menu" size={22} />
          <span className="dock__label">Menyu</span>
        </button>
      </nav>
    </>
  );
}
