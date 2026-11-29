'use client';

/**
 * Umumiy UI komponentlari. Tashqi komponent kutubxonasi ishlatilmaydi —
 * ilova hech qanday CDN yoki og'ir bog'liqlikka tayanmaydi.
 *
 * React JSX matnni avtomatik ekranlaydi, shuning uchun foydalanuvchi kiritgan
 * izoh/nom hech qachon HTML sifatida talqin qilinmaydi (XSS yopiq).
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GLYPH_ICONS, Icon } from './icons';

// ---------------------------------------------------------------------------
// Tugmalar va maydonlar
// ---------------------------------------------------------------------------

export function Button({
  children,
  variant = 'ghost',
  size = 'normal',
  type = 'button',
  disabled,
  busy,
  onClick,
  block,
  title,
  form,
}: {
  children: ReactNode;
  variant?: 'primary' | 'ghost' | 'danger';
  size?: 'normal' | 'small';
  type?: 'button' | 'submit';
  disabled?: boolean;
  busy?: boolean;
  onClick?: () => void;
  block?: boolean;
  title?: string;
  /** Modal pastidagi tugma forma tashqarisida bo'lsa — shu forma `id` si. */
  form?: string;
}) {
  const classes = [
    'button',
    `button--${variant}`,
    size === 'small' ? 'button--small' : '',
    block ? 'button--block' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      className={classes}
      type={type}
      form={form}
      disabled={disabled || busy}
      onClick={onClick}
      title={title}
    >
      {busy ? '…' : children}
    </button>
  );
}

export function IconButton({
  label,
  icon,
  onClick,
  danger,
}: {
  label: string;
  icon: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      className={`icon-button${danger ? ' icon-button--danger' : ''}`}
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
    >
      {GLYPH_ICONS[icon] ? <Icon name={GLYPH_ICONS[icon]} size={16} /> : icon}
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <label className={`field${error ? ' field--invalid' : ''}`} htmlFor={id}>
      <span className="field__label">{label}</span>
      {children(id)}
      {error ? <span className="field__error">{error}</span> : hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export function Select({
  id,
  value,
  options,
  onChange,
  placeholder,
  compact,
  disabled,
  name,
}: {
  id?: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  compact?: boolean;
  disabled?: boolean;
  name?: string;
}) {
  return (
    <select
      id={id}
      name={name}
      className={`input${compact ? ' input--compact' : ''}`}
      value={value}
      disabled={disabled}
      onChange={(event: ChangeEvent<HTMLSelectElement>) => onChange(event.target.value)}
    >
      {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="checkbox">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

// ---------------------------------------------------------------------------
// Kartalar, jadval, holatlar
// ---------------------------------------------------------------------------

export function Card({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card">
      <div className="card__header">
        <h2 className="card__title">{title}</h2>
        {actions ? <div className="card__actions">{actions}</div> : null}
      </div>
      <div className="card__body">{children}</div>
    </section>
  );
}

export interface Column<T> {
  header: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  render(row: T): ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
}: {
  columns: ReadonlyArray<Column<T>>;
  rows: readonly T[];
  rowKey(row: T, index: number): string;
  empty: ReactNode;
}) {
  if (rows.length === 0) return <>{empty}</>;

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th
                key={index}
                className={column.align ? `align-${column.align}` : undefined}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowKey(row, rowIndex)}>
              {columns.map((column, index) => (
                <td
                  key={index}
                  className={column.align ? `align-${column.align}` : undefined}
                  data-label={column.header || undefined}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty__icon" aria-hidden="true">
        <Icon name="sparkles" size={22} />
      </span>
      <p className="empty__title">{title}</p>
      {hint ? <p className="empty__hint">{hint}</p> : null}
      {action ? <div className="empty__action">{action}</div> : null}
    </div>
  );
}

/** Bitta skeleton bo'lak — yuklanayotgan matn yoki blok o'rnida. */
export function Skeleton({
  width,
  height = 12,
  radius,
  className,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number;
  className?: string;
}) {
  return (
    <span
      className={`skeleton${className ? ` ${className}` : ''}`}
      style={{ width: width ?? '100%', height, ...(radius === undefined ? {} : { borderRadius: radius }) }}
    />
  );
}

/** Skeleton satrlari — uzunligi har xil, tabiiy matnga o'xshab. */
export function SkeletonLines({ rows = 4 }: { rows?: number }) {
  const widths = ['100%', '92%', '96%', '70%', '88%', '60%'];
  return (
    <div className="skeleton-lines">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} width={widths[index % widths.length]} height={10} />
      ))}
    </div>
  );
}

/**
 * Yuklanish ko'rsatkichi. Odatda skeleton karta: sarlavha, blok va satrlar —
 * sahifa «sakramaydi», ma'lumot kelganda xuddi shu joyga tushadi.
 * `variant="spin"` — joylashuvi oldindan noma'lum jarayonlar uchun (kirish, fayl o'qish).
 */
export function Spinner({
  label = 'Yuklanmoqda…',
  variant = 'skeleton',
  rows = 5,
}: {
  label?: string;
  variant?: 'skeleton' | 'spin';
  rows?: number;
}) {
  if (variant === 'spin') {
    return (
      <div className="loading">
        <span className="loading__spinner" />
        <span>{label}</span>
      </div>
    );
  }
  return (
    <div className="skeleton-card" role="status" aria-label={label}>
      <div className="skeleton-card__head">
        <Skeleton width={180} height={16} />
        <Skeleton width={260} height={10} />
      </div>
      <div className="skeleton-card__body">
        <Skeleton height={96} radius={10} />
        <SkeletonLines rows={rows} />
      </div>
    </div>
  );
}

export function Badge({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={`badge ${ok ? 'badge--ok' : 'badge--muted'}`}>{children}</span>;
}

export function Pager({
  offset,
  limit,
  total,
  onChange,
  onLimitChange,
  unit = 'ta yozuv',
}: {
  offset: number;
  limit: number;
  total: number;
  onChange: (offset: number) => void;
  /** Berilsa, «Har sahifada» tanlovi chiqadi. */
  onLimitChange?: (limit: number) => void;
  unit?: string;
}) {
  if (total === 0 || (total <= limit && !onLimitChange)) return null;
  const pages = Math.max(1, Math.ceil(total / limit));
  const current = Math.floor(offset / limit) + 1;
  // 1 … 4 5 [6] 7 8 … 20
  const shown: (number | '…')[] = [];
  for (let n = 1; n <= pages; n += 1) {
    if (n === 1 || n === pages || Math.abs(n - current) <= 2) shown.push(n);
    else if (shown[shown.length - 1] !== '…') shown.push('…');
  }
  const go = (n: number): void => onChange((Math.min(Math.max(n, 1), pages) - 1) * limit);

  return (
    <div className="pager">
      {onLimitChange ? (
        <label className="pager__size">
          <span>Har sahifada:</span>
          <select className="input input--compact" value={limit} onChange={(event) => onLimitChange(Number(event.target.value))}>
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span />
      )}
      {pages > 1 ? (
        <div className="pager__pages">
          <button type="button" className="pager__btn" aria-label="Oldingi" disabled={current === 1} onClick={() => go(current - 1)}>
            ‹
          </button>
          {shown.map((n, index) =>
            n === '…' ? (
              <span key={`gap-${index}`} className="pager__gap">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                className={`pager__btn${n === current ? ' pager__btn--active' : ''}`}
                aria-current={n === current ? 'page' : undefined}
                onClick={() => go(n)}
              >
                {n}
              </button>
            ),
          )}
          <button type="button" className="pager__btn" aria-label="Keyingi" disabled={current === pages} onClick={() => go(current + 1)}>
            ›
          </button>
        </div>
      ) : (
        <span />
      )}
      <span className="pager__info">
        <b>{total.toLocaleString('ru-RU')}</b> {unit}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  icon,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Sarlavha yonidagi ikonka. */
  icon?: ReactNode;
  className?: string;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.classList.remove('modal-open');
    };
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`modal${wide ? ' modal--wide' : ''}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal__header">
          {icon ? <span className="modal__icon">{icon}</span> : null}
          <h2 className="modal__title">{title}</h2>
          <IconButton label="Yopish" icon="✕" onClick={onClose} />
        </div>
        <div className="modal__body">{children}</div>
        {footer ? <div className="modal__footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmText = 'Ha',
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>Bekor qilish</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmText}
          </Button>
        </>
      }
    >
      <p className="modal__message">{message}</p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Forma yordamchisi
// ---------------------------------------------------------------------------

export interface FormState {
  busy: boolean;
  error: string;
  field: string | null;
}

export function useFormSubmit(action: () => Promise<void>) {
  const [state, setState] = useState<FormState>({ busy: false, error: '', field: null });

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setState({ busy: true, error: '', field: null });
      try {
        await action();
        setState({ busy: false, error: '', field: null });
      } catch (error) {
        const { errorMessage, errorField } = await import('@/lib/api');
        setState({ busy: false, error: errorMessage(error), field: errorField(error) });
      }
    },
    [action],
  );

  return { ...state, submit, setError: (message: string) => setState({ busy: false, error: message, field: null }) };
}

export function FormError({ message }: { message: string }) {
  if (!message) return null;
  return <p className="form-error">{message}</p>;
}

/** Fokusni birinchi maydonga qo'yadi. */
export function useAutoFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}
