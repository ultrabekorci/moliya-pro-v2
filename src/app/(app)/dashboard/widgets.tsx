'use client';

/**
 * Dashboard vidjetlari: KPI kartalari, kirim/chiqim kombinatsiyalangan
 * grafigi, qoldiq kartasi va ulushlar ro'yxatlari.
 *
 * Ranglar `globals.css` dagi `--tone-*` va `--viz-*` tokenlaridan olinadi —
 * ular yorug' va qorong'i rejim uchun alohida tekshirilgan (rang ko'rmaslik
 * holatida ham bir-biridan ajraladi). Matn hech qachon seriya rangida emas:
 * rang belgisi (nuqta, ikonka, chiziq) matn yonida turadi.
 */

import { useId, useState } from 'react';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Icon } from '@/components/icons';
import { AccountIcon } from '@/components/entity-icons';
import type { IconName } from '@/components/icons';
import { barPath, compact, niceCeil, useWidth } from '@/components/charts';
import { formatHuman, formatShort } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import type { AccountBalance, FirmCard, NamedTotal, TrendPoint } from '@/shared/types';

export type Tone = 'teal' | 'amber' | 'blue' | 'rose';

/** Kategorik ranglar — doim shu tartibda, hech qachon aylantirilmaydi. */
export const TONE_ORDER: readonly Tone[] = ['teal', 'amber', 'blue', 'rose'];

// ---------------------------------------------------------------------------
// Kichik bo'laklar
// ---------------------------------------------------------------------------

/** O'zgarish yorlig'i: yo'nalish strelkasi + foiz. Rang yaxshi/yomonni bildiradi. */
export function DeltaPill({
  percent,
  inverse = false,
  unit = '%',
}: {
  percent: number | null | undefined;
  inverse?: boolean;
  /** `p.p.` — foiz punkti (masalan marja o'zgarishi). */
  unit?: '%' | 'p.p.';
}) {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return null;
  const rounded = Math.round(percent * 10) / 10;
  const good = inverse ? rounded <= 0 : rounded >= 0;
  return (
    <span className={`delta-pill ${good ? 'delta-pill--good' : 'delta-pill--bad'}`} title="Oldingi davrga nisbatan">
      <Icon name={rounded >= 0 ? 'arrowUp' : 'arrowDown'} size={12} />
      {Math.abs(rounded).toFixed(1).replace('.', ',')}
      {unit === '%' ? '%' : ' p.p.'}
    </span>
  );
}

/**
 * Qisqartirilgan son: bosilganda (telefonda ham) to'liq qiymatni ko'rsatadi,
 * yana bosilsa qisqasiga qaytadi. Kompyuterda sichqoncha ostida ham ko'rinadi.
 * Havola ichida tursa — bosish havolani ochmaydi, faqat sonni almashtiradi.
 */
export function Reveal({
  short,
  full,
  className,
  as = 'span',
}: {
  short: string;
  full: string | undefined;
  className?: string;
  as?: 'span' | 'strong';
}) {
  const [open, setOpen] = useState(false);
  const Tag = as;
  if (!full || full === short) return <Tag className={className}>{short}</Tag>;
  return (
    <Tag
      className={`reveal${open ? ' reveal--open' : ''}${className ? ` ${className}` : ''}`}
      title={open ? undefined : full}
      role="button"
      tabIndex={0}
      aria-label={full}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOpen((value) => !value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setOpen((value) => !value);
        }
      }}
    >
      {open ? full : short}
    </Tag>
  );
}

/**
 * Katta summalar qisqa: `269,4 mln`, `1,26 mlrd`. Million ostida — to'liq son.
 * To'liq qiymat `title` orqali (sichqoncha bilan) ko'rinadi.
 */
export function shortMoney(minor: number, currency: string): string {
  const major = minor / 100;
  const abs = Math.abs(major);
  const fmt = (value: number, digits: number): string =>
    value.toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: digits }).replace(/\s/g, ' ');
  if (abs >= 1e9) return `${fmt(major / 1e9, 2)} mlrd`;
  if (abs >= 1e6) return `${fmt(major / 1e6, 1)} mln`;
  return formatMinor(minor, currency, { maxDecimals: 0 });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.charAt(0) ?? '') + (parts[1]?.charAt(0) ?? '')).toUpperCase() || '•';
}

/** Silliq egri chiziq (monoton kubik) — keskin cho'qqilarsiz, nuqtalardan o'tadi. */
function smoothPath(xs: readonly number[], ys: readonly number[]): string {
  const n = xs.length;
  if (n === 0) return '';
  if (n === 1) return `M ${xs[0]} ${ys[0]}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(xs[i + 1]! - xs[i]!);
    slope.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]! || 1));
  }
  const tangent: number[] = [slope[0]!];
  for (let i = 1; i < n - 1; i += 1) {
    const a = slope[i - 1]!;
    const b = slope[i]!;
    tangent.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b));
  }
  tangent.push(slope[n - 2]!);

  let d = `M ${xs[0]!.toFixed(1)} ${ys[0]!.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i]! / 3;
    d += ` C ${(xs[i]! + h).toFixed(1)} ${(ys[i]! + tangent[i]! * h).toFixed(1)}, ${(xs[i + 1]! - h).toFixed(1)} ${(
      ys[i + 1]! -
      tangent[i + 1]! * h
    ).toFixed(1)}, ${xs[i + 1]!.toFixed(1)} ${ys[i + 1]!.toFixed(1)}`;
  }
  return d;
}

// ---------------------------------------------------------------------------
// KPI kartasi
// ---------------------------------------------------------------------------

function AreaSpark({ values, tone }: { values: readonly number[]; tone: Tone }) {
  const gradient = useId();
  if (values.length < 2) return null;
  const w = 120;
  const h = 44;
  const pad = 4;
  const min = Math.min(0, ...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const xs = values.map((_, i) => pad + ((w - pad * 2) * i) / (values.length - 1));
  const ys = values.map((v) => pad + (h - pad * 2) * (1 - (v - min) / span));
  const line = smoothPath(xs, ys);
  const area = `${line} L ${xs[xs.length - 1]} ${h} L ${xs[0]} ${h} Z`;
  return (
    <svg className={`kpi__spark tone-${tone}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--tone)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--tone)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradient})`} />
      <path d={line} className="kpi__spark-line" />
    </svg>
  );
}

export function KpiCard({
  label,
  value,
  icon,
  tone,
  deltaPercent,
  deltaUnit,
  inverse,
  spark,
  note,
  title,
}: {
  label: string;
  value: string;
  /** To'liq qiymat — qisqartirilgan son ustiga olib borganda. */
  title?: string;
  deltaUnit?: '%' | 'p.p.';
  icon: IconName;
  tone: Tone;
  deltaPercent?: number | null;
  inverse?: boolean;
  spark?: readonly number[];
  note?: string;
}) {
  return (
    <div className={`kpi tone-${tone}`}>
      <div className="kpi__top">
        <span className="kpi__label">{label}</span>
        <span className="kpi__icon">
          <Icon name={icon} size={20} />
        </span>
      </div>
      <Reveal as="strong" className="kpi__value" short={value} full={title} />
      <div className="kpi__foot">
        <div className="kpi__meta">
          <DeltaPill percent={deltaPercent} {...(inverse ? { inverse } : {})} {...(deltaUnit ? { unit: deltaUnit } : {})} />
          {note ? <span className="kpi__note">{note}</span> : null}
        </div>
        {spark ? <AreaSpark values={spark} tone={tone} /> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kirim va chiqim — kombinatsiyalangan grafik
// ---------------------------------------------------------------------------

const CHART_HEIGHT = 300;
const PAD = { top: 16, right: 8, bottom: 30, left: 56 };

/**
 * Kirim — ustunlar, chiqim — silliq chiziq va ostidagi yengil maydon.
 * Ikkalasi bir o'lchov (pul) va bitta o'qda: ikkinchi o'q yo'q.
 */
function ComboChart({ points, currency }: { points: readonly TrendPoint[]; currency: string }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [host, width] = useWidth<HTMLDivElement>(720);
  const ids = useId();

  if (points.length === 0) return <p className="viz__empty">Bu davr uchun ma’lumot yo‘q</p>;

  const W = Math.max(width, 280);
  const plotW = W - PAD.left - PAD.right;
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;
  const max = niceCeil(points.reduce((m, p) => Math.max(m, p.incomeMinor, p.expenseMinor), 0));
  const y = (v: number): number => PAD.top + plotH - (v / max) * plotH;
  const slot = plotW / points.length;
  const barW = Math.max(3, Math.min(24, slot * 0.55));
  const cx = (i: number): number => PAD.left + slot * (i + 0.5);
  const xs = points.map((_, i) => cx(i));
  const ys = points.map((p) => y(p.expenseMinor));
  const line = smoothPath(xs, ys);
  const area = `${line} L ${xs[xs.length - 1]} ${y(0)} L ${xs[0]} ${y(0)} Z`;
  const labelEvery = Math.ceil(points.length / Math.max(3, Math.floor(plotW / 64)));
  const active = hovered === null ? null : points[hovered];

  let tooltip: CSSProperties | undefined;
  if (hovered !== null) {
    const percent = (cx(hovered) / W) * 100;
    tooltip =
      percent < 22
        ? { left: `${percent}%` }
        : percent > 78
          ? { right: `${100 - percent}%` }
          : { left: `${percent}%`, transform: 'translateX(-50%)' };
  }

  return (
    <div className="combo" ref={host}>
      <svg
        className="combo__svg"
        width={W}
        height={CHART_HEIGHT}
        viewBox={`0 0 ${W} ${CHART_HEIGHT}`}
        role="img"
        aria-label="Kirim va chiqim dinamikasi"
        onMouseLeave={() => setHovered(null)}
      >
        <defs>
          <linearGradient id={`${ids}bar`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--viz-income)" stopOpacity="1" />
            <stop offset="100%" stopColor="var(--viz-income)" stopOpacity="0.55" />
          </linearGradient>
          <linearGradient id={`${ids}area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--viz-expense)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--viz-expense)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {Array.from({ length: 5 }, (_, i) => {
          const value = (max / 4) * i;
          return (
            <g key={i}>
              <line className="viz-grid" x1={PAD.left} x2={W - PAD.right} y1={y(value)} y2={y(value)} />
              <text className="viz-axis-label" x={PAD.left - 10} y={y(value) + 4} textAnchor="end">
                {compact(value, currency)}
              </text>
            </g>
          );
        })}

        {hovered !== null ? (
          <rect className="viz-band" x={cx(hovered) - slot / 2} y={PAD.top} width={slot} height={plotH} rx={8} />
        ) : null}

        {points.map((p, i) => {
          const h = p.incomeMinor > 0 ? Math.max(y(0) - y(p.incomeMinor), 2) : 0;
          return h > 0 ? (
            <path
              key={p.key}
              className={`combo__bar${hovered !== null && hovered !== i ? ' combo__bar--dim' : ''}`}
              d={barPath(cx(i) - barW / 2, y(0) - h, barW, h, 5)}
              fill={`url(#${ids}bar)`}
            />
          ) : null;
        })}

        <path d={area} fill={`url(#${ids}area)`} />
        <path d={line} className="combo__line" />

        {hovered !== null && active ? (
          <circle className="combo__dot" cx={cx(hovered)} cy={y(active.expenseMinor)} r={5} />
        ) : null}

        {points.map((p, i) =>
          i % labelEvery === 0 || (i === points.length - 1 && i % labelEvery >= Math.ceil(labelEvery / 2)) ? (
            <text key={p.key} className="viz-axis-label" x={cx(i)} y={CHART_HEIGHT - 8} textAnchor="middle">
              {formatShort(p.key)}
            </text>
          ) : null,
        )}

        {points.map((p, i) => (
          <rect
            key={`hit-${p.key}`}
            className="viz-hit"
            x={cx(i) - slot / 2}
            y={PAD.top}
            width={slot}
            height={plotH}
            onMouseEnter={() => setHovered(i)}
          />
        ))}
      </svg>

      {active ? (
        <div className="viz-tooltip" role="tooltip" style={tooltip}>
          <div className="viz-tooltip__title">{formatHuman(active.key)}</div>
          <div className="viz-tooltip__row">
            <span className="legend-dot tone-income" />
            <span>Kirim: </span>
            <strong>{formatMinor(active.incomeMinor, currency, { maxDecimals: 0 })}</strong>
          </div>
          <div className="viz-tooltip__row">
            <span className="legend-dot tone-expense" />
            <span>Chiqim: </span>
            <strong>{formatMinor(active.expenseMinor, currency, { maxDecimals: 0 })}</strong>
          </div>
          <div className="viz-tooltip__row viz-tooltip__row--net">
            <span>Sof: </span>
            <strong>{formatMinor(active.incomeMinor - active.expenseMinor, currency, { maxDecimals: 0 })}</strong>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface Totals {
  incomeMinor: number;
  expenseMinor: number;
  profitMinor: number;
}

function growth(now: number, then: number): number | null {
  if (then === 0) return null;
  return ((now - then) / Math.abs(then)) * 100;
}

export function CashflowCard({
  points,
  current,
  previous,
  currency,
}: {
  points: readonly TrendPoint[];
  current: Totals;
  previous: Totals;
  currency: string;
}) {
  const full = (minor: number): string => formatMinor(minor, currency, { maxDecimals: 0 });
  return (
    <section className="card-x cashflow">
      <div className="cashflow__head">
        <span className="chip-icon tone-teal">
          <Icon name="pulse" size={20} />
        </span>
        <div className="cashflow__title">
          <h2 className="cashflow__heading">Kirim va chiqim</h2>
        </div>
        <div className="cashflow__legend">
          <span className="legend-pill">
            <span className="legend-dot tone-income" />
            Kirim
          </span>
          <span className="legend-pill">
            <span className="legend-line tone-expense" />
            Chiqim
          </span>
        </div>
      </div>

      <ComboChart points={points} currency={currency} />

      {/* Kirim − Chiqim = Sof foyda: sof foyda shu yerda, katta. */}
      <div className="equation">
        <div className="equation__part">
          <span className="equation__label">
            <span className="legend-dot tone-income" />
            Kirim
          </span>
          <Reveal as="strong" short={shortMoney(current.incomeMinor, currency)} full={full(current.incomeMinor)} />
          <DeltaPill percent={growth(current.incomeMinor, previous.incomeMinor)} />
        </div>
        <span className="equation__op" aria-hidden="true">
          −
        </span>
        <div className="equation__part">
          <span className="equation__label">
            <span className="legend-dot tone-expense" />
            Chiqim
          </span>
          <Reveal as="strong" short={shortMoney(current.expenseMinor, currency)} full={full(current.expenseMinor)} />
          <DeltaPill percent={growth(current.expenseMinor, previous.expenseMinor)} inverse />
        </div>
        <span className="equation__op" aria-hidden="true">
          =
        </span>
        <div className="equation__part equation__part--result">
          <span className="equation__label">Sof foyda</span>
          <Reveal
            as="strong"
            {...(current.profitMinor < 0 ? { className: 'equation__neg' } : {})}
            short={shortMoney(current.profitMinor, currency)}
            full={full(current.profitMinor)}
          />
          <DeltaPill percent={growth(current.profitMinor, previous.profitMinor)} />
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Umumiy qoldiq — to'q kartochka
// ---------------------------------------------------------------------------

export function BalanceCard({ balances, baseCurrency }: { balances: readonly AccountBalance[]; baseCurrency: string }) {
  const visible = balances.filter((balance) => balance.showInBalance);
  const total = visible.reduce((sum, balance) => sum + balance.baseBalanceMinor, 0);
  const positive = visible.reduce((sum, b) => sum + Math.max(b.baseBalanceMinor, 0), 0) || 1;

  return (
    <section className="balance-card">
      <div className="balance-card__head">
        <span className="balance-card__label">Umumiy qoldiq</span>
        <span className="balance-card__icon">
          <Icon name="wallet" size={20} />
        </span>
      </div>
      <Reveal
        as="strong"
        className="balance-card__value"
        short={shortMoney(total, baseCurrency)}
        full={formatMinor(total, baseCurrency, { maxDecimals: 0 })}
      />

      <ul className="balance-card__list">
        {visible.map((balance) => {
          const share = Math.max(0, Math.min(100, (Math.max(balance.baseBalanceMinor, 0) / positive) * 100));
          return (
            <li key={balance.accountId}>
              <div className="balance-card__row">
                <span className="balance-card__name">
                  <span className="balance-card__acc-icon">
                    <AccountIcon account={balance} size={14} />
                  </span>
                  {balance.name}
                </span>
                <Reveal
                  as="strong"
                  {...(balance.balanceMinor < 0 ? { className: 'balance-card__neg' } : {})}
                  short={
                    Math.abs(balance.balanceMinor) >= 100_000_000
                      ? shortMoney(balance.balanceMinor, balance.currency)
                      : formatMinor(balance.balanceMinor, balance.currency, { withSymbol: true, maxDecimals: 0 })
                  }
                  full={formatMinor(balance.balanceMinor, balance.currency, { withSymbol: true, maxDecimals: 0 })}
                />
              </div>
              <span className="balance-card__track">
                <span style={{ width: `${share}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Ulushlar ro'yxati (progress)
// ---------------------------------------------------------------------------

export function ShareList({
  title,
  subtitle,
  items,
  currency,
  icon,
  iconFor,
  hrefFor,
  limit = 5,
}: {
  title: string;
  subtitle?: string;
  items: readonly NamedTotal[];
  currency: string;
  icon: IconName;
  /** Har bir qatorga o'z ikonkasi (kategoriya, hisob turi). */
  iconFor?: (row: NamedTotal) => IconName;
  /** Qator bosilganda ochiladigan manzil. */
  hrefFor?: (row: NamedTotal) => string;
  limit?: number;
}) {
  const sorted = [...items].sort((a, b) => b.totalMinor - a.totalMinor);
  const head = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  const rows =
    rest.length > 0
      ? [...head, { id: '__other__', name: `Boshqalar (${rest.length})`, totalMinor: rest.reduce((s, r) => s + r.totalMinor, 0) }]
      : head;
  const total = rows.reduce((sum, row) => sum + Math.max(row.totalMinor, 0), 0) || 1;

  return (
    <section className="card-x">
      <div className="card-x__head">
        <div>
          <h2 className="card-x__title">{title}</h2>
          {subtitle ? <span className="card-x__sub">{subtitle}</span> : null}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="viz__empty">Ma’lumot yo‘q</p>
      ) : (
        <ul className="share-list">
          {rows.map((row, index) => {
            const percent = (Math.max(row.totalMinor, 0) / total) * 100;
            const tone = row.id === '__other__' ? 'muted' : TONE_ORDER[index % TONE_ORDER.length];
            return (
              <li key={row.id} className={`share-list__item tone-${tone}`}>
                {(() => {
                  const body = (
                    <>
                <div className="share-list__row">
                  <span className="chip-icon chip-icon--sm">
                    <Icon name={row.id !== '__other__' && iconFor ? iconFor(row) : icon} size={16} />
                  </span>
                  <span className="share-list__name" title={row.name}>
                    {row.name}
                  </span>
                  <Reveal
                    className="share-list__amount"
                    short={shortMoney(row.totalMinor, currency)}
                    full={formatMinor(row.totalMinor, currency, { maxDecimals: 0 })}
                  />
                  <strong className="share-list__pct">{percent.toFixed(0)}%</strong>
                </div>
                <span className="share-list__track">
                  <span style={{ width: `${Math.max(percent, 1)}%` }} />
                </span>
                    </>
                  );
                  return hrefFor && row.id !== '__other__' ? (
                    <Link className="row-link row-link--block" href={hrefFor(row)} title="Yozuvlarni ko‘rish">
                      {body}
                    </Link>
                  ) : (
                    body
                  );
                })()}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Reyting ro'yxati — savdo nuqtalari
// ---------------------------------------------------------------------------

export function RankList({
  title,
  current,
  previous,
  currency,
  limit = 5,
  hrefFor,
}: {
  title: string;
  current: readonly NamedTotal[];
  previous: readonly NamedTotal[];
  currency: string;
  limit?: number;
  /** Qator bosilganda ochiladigan manzil (o'sha nuqtaning yozuvlari). */
  hrefFor?: (row: NamedTotal) => string;
}) {
  const before = new Map(previous.map((item) => [item.id, item.totalMinor]));
  const rows = [...current].sort((a, b) => b.totalMinor - a.totalMinor).slice(0, limit);

  return (
    <section className="card-x">
      <div className="card-x__head">
        <h2 className="card-x__title">{title}</h2>
      </div>
      {rows.length === 0 ? (
        <p className="viz__empty">Ma’lumot yo‘q</p>
      ) : (
        <ul className="rank-list">
          {rows.map((row, index) => {
            const inner = (
              <>
                <span className="rank-list__avatar">
                  {initials(row.name)}
                  <span className="rank-list__place">{index + 1}</span>
                </span>
                <span className="rank-list__name" title={row.name}>
                  {row.name}
                </span>
                <span className="rank-list__side">
                  <Reveal
                    as="strong"
                    short={shortMoney(row.totalMinor, currency)}
                    full={formatMinor(row.totalMinor, currency, { maxDecimals: 0 })}
                  />
                  <DeltaPill percent={growth(row.totalMinor, before.get(row.id) ?? 0)} />
                </span>
                {hrefFor ? <Icon name="arrowUp" size={14} /> : null}
              </>
            );
            return (
              <li key={row.id} className="rank-list__item">
                {hrefFor ? (
                  <Link className="row-link" href={hrefFor(row)} title="Yozuvlarni ko‘rish">
                    {inner}
                  </Link>
                ) : (
                  inner
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Firmalar — har biri ustunli mini-grafik bilan
// ---------------------------------------------------------------------------

export function FirmOverview({ cards, currency }: { cards: readonly FirmCard[]; currency: string }) {
  const visible = cards.filter((card) => card.incomeMinor !== 0 || card.expenseMinor !== 0);
  const max = visible.reduce((m, c) => Math.max(m, c.incomeMinor, c.expenseMinor), 0) || 1;

  return (
    <section className="card-x">
      <div className="card-x__head">
        <h2 className="card-x__title">Firmalar</h2>
      </div>
      {visible.length === 0 ? (
        <p className="viz__empty">Ma’lumot yo‘q</p>
      ) : (
        <ul className="firm-list">
          {visible.map((card) => (
            <li key={card.id} className="firm-list__item">
              <div className="firm-list__text">
                <span className="firm-list__name">{card.name}</span>
                <strong className={`firm-list__profit${card.profitMinor < 0 ? ' firm-list__profit--neg' : ''}`}>
                  <Reveal short={shortMoney(card.profitMinor, currency)} full={formatMinor(card.profitMinor, currency, { maxDecimals: 0 })} />
                </strong>
                <span className="firm-list__margin">
                  marja {card.marginPercent === null ? '—' : `${card.marginPercent.toFixed(1).replace('.', ',')}%`}
                </span>
              </div>
              <div className="firm-list__bars">
                <span
                  className="firm-list__bar tone-income"
                  tabIndex={0}
                  data-tip={`Kirim: ${shortMoney(card.incomeMinor, currency)}`}
                  aria-label={`Kirim: ${formatMinor(card.incomeMinor, currency, { maxDecimals: 0 })}`}
                  style={{ height: `${(card.incomeMinor / max) * 100}%` }}
                />
                <span
                  className="firm-list__bar tone-expense"
                  tabIndex={0}
                  data-tip={`Chiqim: ${shortMoney(card.expenseMinor, currency)}`}
                  aria-label={`Chiqim: ${formatMinor(card.expenseMinor, currency, { maxDecimals: 0 })}`}
                  style={{ height: `${(card.expenseMinor / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="firm-list__legend">
        <span className="legend-pill">
          <span className="legend-dot tone-income" />
          Kirim
        </span>
        <span className="legend-pill">
          <span className="legend-dot tone-expense" />
          Chiqim
        </span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Yuklanish skeleti — dashboard joylashuvining aynan nusxasi
// ---------------------------------------------------------------------------

function Bone({ w = '100%', h = 12, r }: { w?: number | string; h?: number; r?: number }) {
  return <span className="skeleton" style={{ width: w, height: h, ...(r === undefined ? {} : { borderRadius: r }) }} />;
}

export function DashboardSkeleton() {
  return (
    <div className="dashboard__content" role="status" aria-label="Yuklanmoqda…">
      <div className="kpi-grid">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="kpi kpi--skeleton" key={index}>
            <div className="kpi__top">
              <Bone w={90} h={12} />
              <Bone w={44} h={44} r={12} />
            </div>
            <Bone w="70%" h={26} r={8} />
            <div className="kpi__foot">
              <Bone w={60} h={20} r={999} />
              <Bone w={110} h={40} r={8} />
            </div>
          </div>
        ))}
      </div>
      <div className="dash-row dash-row--main">
        <div className="card-x">
          <div className="skeleton-row">
            <Bone w={44} h={44} r={12} />
            <div className="skeleton-lines" style={{ flex: 1 }}>
              <Bone w={120} h={12} />
              <Bone w={220} h={26} r={8} />
            </div>
          </div>
          <div className="skeleton-chart">
            {[40, 65, 50, 80, 55, 90, 70, 60, 85, 45, 75, 95].map((height, index) => (
              <Bone key={index} w="5%" h={height * 2.4} r={6} />
            ))}
          </div>
        </div>
        <div className="dash-col">
          <div className="card-x">
            <Bone w={120} h={12} />
            <div style={{ height: 12 }} />
            <Bone w="60%" h={30} r={8} />
            <div style={{ height: 20 }} />
            <div className="skeleton-lines">
              {Array.from({ length: 4 }, (_, index) => (
                <Bone key={index} h={10} />
              ))}
            </div>
          </div>
          <div className="card-x">
            <div className="skeleton-lines">
              {Array.from({ length: 4 }, (_, index) => (
                <Bone key={index} h={10} w={index % 2 ? '80%' : '100%'} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
