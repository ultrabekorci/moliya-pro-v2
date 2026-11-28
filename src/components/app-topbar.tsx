'use client';

/**
 * Yuqori panel: menyuni yig'ish, tezkor qidiruv (Ctrl+K), mavzu, sozlamalar
 * va profil menyusi.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApp, useTheme } from './providers';
import { NAV } from './app-sidebar';
import { Icon } from './icons';
import type { IconName } from './icons';

const COLLAPSE_KEY = 'moliya.sidebar';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = (parts[0]?.charAt(0) ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '');
  return letters.toUpperCase() || '?';
}

/** Tashqariga bosilganda yoki Esc bosilganda yopiladigan ochiluvchi blok. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

// ---------------------------------------------------------------------------
// Tezkor qidiruv
// ---------------------------------------------------------------------------

interface Command {
  id: string;
  label: string;
  group: string;
  icon: IconName;
  href: string;
}

function CommandPalette({ onClose }: { onClose: () => void }) {
  const { allowed, memberships, organization, switchOrganization } = useApp();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const commands = useMemo<Command[]>(() => {
    const pages = NAV.filter((item) => item.visible(allowed)).map((item) => ({
      id: item.href,
      label: item.label,
      group: 'Sahifalar',
      icon: item.icon,
      href: item.href,
    }));
    const settings: Command[] = [
      { id: 's-profile', label: 'Hisobim', group: 'Sozlamalar', icon: 'user', href: '/settings?section=profile' },
      { id: 's-fx', label: 'Valyuta kursi', group: 'Sozlamalar', icon: 'card', href: '/settings?section=fx' },
      { id: 's-import', label: 'Fayldan import', group: 'Sozlamalar', icon: 'arrowDown', href: '/settings?section=import' },
    ];
    const orgs: Command[] = memberships
      .filter((item) => item.organization.id !== organization.id && item.status === 'active')
      .map((item) => ({
        id: `org:${item.organization.id}`,
        label: item.organization.name,
        group: 'Tashkilotga o‘tish',
        icon: 'building' as IconName,
        href: '',
      }));
    return [...pages, ...settings, ...orgs];
  }, [allowed, memberships, organization.id]);

  const needle = query.trim().toLowerCase();
  const results = needle === '' ? commands : commands.filter((item) => item.label.toLowerCase().includes(needle));

  const run = (command: Command | undefined): void => {
    if (!command) return;
    onClose();
    if (command.id.startsWith('org:')) void switchOrganization(command.id.slice(4));
    else router.push(command.href);
  };

  let lastGroup = '';

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Tezkor qidiruv" onMouseDown={(event) => event.stopPropagation()}>
        <div className="palette__search">
          <Icon name="search" size={18} />
          <input
            ref={input}
            className="palette__input"
            placeholder="Sahifa yoki amalni qidiring…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((index) => Math.min(index + 1, results.length - 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((index) => Math.max(index - 1, 0));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                run(results[active]);
              } else if (event.key === 'Escape') {
                onClose();
              }
            }}
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <ul className="palette__list" role="listbox">
          {results.length === 0 ? <li className="palette__empty">Hech narsa topilmadi</li> : null}
          {results.map((item, index) => {
            const head = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <li key={item.id}>
                {head ? <span className="palette__group">{head}</span> : null}
                <button
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  className={`palette__item${index === active ? ' palette__item--active' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => run(item)}
                >
                  <Icon name={item.icon} size={17} />
                  {item.label}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Profil menyusi
// ---------------------------------------------------------------------------

export function UserMenu() {
  const { user, organization, memberships, switchOrganization, logout } = useApp();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const others = memberships.filter((item) => item.organization.id !== organization.id && item.status === 'active');

  return (
    <div className="topbar__menu" ref={ref}>
      <button
        type="button"
        className="topbar__avatar"
        aria-haspopup="menu"
        aria-expanded={open}
        title={user.displayName}
        onClick={() => setOpen((current) => !current)}
      >
        {initials(user.displayName)}
      </button>

      {open ? (
        <div className="user-menu" role="menu">
          <div className="user-menu__head">
            <span className="user-menu__avatar">{initials(user.displayName)}</span>
            <span className="user-menu__who">
              <strong>{user.displayName}</strong>
              <span>{user.email ?? user.login ?? ''}</span>
            </span>
          </div>

          <span className="user-menu__label">Boshqaruv</span>
          <Link className="user-menu__item" role="menuitem" href="/settings?section=profile" onClick={close}>
            <Icon name="user" size={17} />
            Hisobim
          </Link>
          <Link className="user-menu__item" role="menuitem" href="/settings" onClick={close}>
            <Icon name="settings" size={17} />
            Sozlamalar
          </Link>
          <Link className="user-menu__item" role="menuitem" href="/settings?section=providers" onClick={close}>
            <Icon name="lock" size={17} />
            Kirish usullari
          </Link>

          <span className="user-menu__label">Tashkilotlar</span>
          <span className="user-menu__item user-menu__item--current">
            <Icon name="building" size={17} />
            <span className="user-menu__org">{organization.name}</span>
            <Icon name="check" size={16} />
          </span>
          {others.map((item) => (
            <button
              key={item.organization.id}
              type="button"
              role="menuitem"
              className="user-menu__item"
              onClick={() => {
                close();
                void switchOrganization(item.organization.id);
              }}
            >
              <Icon name="building" size={17} />
              <span className="user-menu__org">{item.organization.name}</span>
            </button>
          ))}
          <Link className="user-menu__item user-menu__item--accent" role="menuitem" href="/organization/new" onClick={close}>
            <Icon name="plus" size={17} />
            Yangi tashkilot
          </Link>

          <button
            type="button"
            role="menuitem"
            className="user-menu__logout"
            onClick={() => {
              close();
              void logout();
            }}
          >
            <Icon name="logout" size={17} />
            Chiqish
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panelning o'zi
// ---------------------------------------------------------------------------

export function AppTopbar() {
  const { toggle } = useTheme();
  const [palette, setPalette] = useState(false);

  // Yig'ilgan menyu holati brauzerda eslab qolinadi.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(COLLAPSE_KEY) === 'collapsed') {
        document.documentElement.dataset.sidebar = 'collapsed';
      }
    } catch {
      // localStorage bloklangan bo'lishi mumkin.
    }
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette((current) => !current);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const toggleSidebar = (): void => {
    const root = document.documentElement;
    const next = root.dataset.sidebar === 'collapsed' ? 'open' : 'collapsed';
    root.dataset.sidebar = next;
    try {
      window.localStorage.setItem(COLLAPSE_KEY, next);
    } catch {
      // e'tiborsiz
    }
  };

  return (
    <header className="topbar">
      <button type="button" className="topbar__icon topbar__collapse" title="Menyuni yig‘ish" onClick={toggleSidebar}>
        <Icon name="panel" size={19} />
      </button>

      <button type="button" className="topbar__search" onClick={() => setPalette(true)}>
        <Icon name="search" size={17} />
        <span>Qidirish…</span>
        <kbd className="kbd">Ctrl K</kbd>
      </button>

      <div className="topbar__right">
        <button type="button" className="topbar__icon" title="Mavzuni almashtirish" onClick={toggle}>
          <span className="theme-icon theme-icon--light">
            <Icon name="moon" size={19} />
          </span>
          <span className="theme-icon theme-icon--dark">
            <Icon name="sun" size={19} />
          </span>
        </button>
        <Link className="topbar__icon" href="/settings" title="Sozlamalar">
          <Icon name="settings" size={19} />
        </Link>
        <span className="topbar__sep" aria-hidden="true" />
        <UserMenu />
      </div>

      {palette ? <CommandPalette onClose={() => setPalette(false)} /> : null}
    </header>
  );
}
