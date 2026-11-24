'use client';

/**
 * Grafiklar — qo'lda yozilgan SVG. Chart.js yoki boshqa kutubxona yo'q:
 * paket hajmi kichik qoladi va sahifa tashqi skript yuklamaydi.
 *
 * Ranglar `globals.css` dagi CSS o'zgaruvchilaridan olinadi (yorug'/qorong'i
 * rejim uchun alohida tanlangan qadamlar), shuning uchun bu yerda hex kod yo'q.
 * Ikki qatorli grafikda legenda majburiy — rang yagona ajratuvchi belgi
 * bo'lib qolmasligi kerak.
 */

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { formatHuman, formatShort } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import type { NamedTotal, TrendPoint } from '@/shared/types';

const GAP = 2;
const SIZE = { width: 720, height: 260 };
const PADDING = { top: 12, right: 8, bottom: 28, left: 60 };
const PLOT_WIDTH = SIZE.width - PADDING.left - PADDING.right;
const PLOT_HEIGHT = SIZE.height - PADDING.top - PADDING.bottom;

export function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

export function compact(minor: number, currency: string): string {
  const abs = Math.abs(minor);
  const units = [
    { limit: 1e11, suffix: ' mlrd', divisor: 1e11 },
    { limit: 1e8, suffix: ' mln', divisor: 1e8 },
    { limit: 1e5, suffix: ' ming', divisor: 1e5 },
  ];
  for (const unit of units) {
    if (abs >= unit.limit) {
      const value = minor / unit.divisor;
      return `${value.toFixed(value >= 10 ? 0 : 1).replace('.', ',')}${unit.suffix}`;
    }
  }
  return formatMinor(minor, currency, { maxDecimals: 0 });
}

/** Ustun uchi 4px radius bilan yumaloqlangan, asos esa tekis. */
export function barPath(x: number, y: number, width: number, height: number, radius = 4): string {
  const r = Math.max(0, Math.min(radius, width / 2, height));
  return [
    `M ${x} ${y + height}`,
    `L ${x} ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `L ${x + width - r} ${y}`,
    `Q ${x + width} ${y} ${x + width} ${y + r}`,
    `L ${x + width} ${y + height}`,
    'Z',
  ].join(' ');
}

/**
 * Tooltipni ustunning tepasiga joylashtiradi.
 *
 * Joylashtirilmasa `position: absolute` uni oqimdagi joyida — grafikdan
 * pastda — qoldiradi: sichqoncha ustunni yoritadi, lekin summalar ko'rinmaydi.
 * Chekkalarda markazga qo'yish esa uni panel tashqarisiga chiqaradi, shuning
 * uchun chetdagilar o'z qirrasi bilan bog'lanadi.
 */
function tooltipAnchor(
  index: number,
  count: number,
  width: number = SIZE.width,
  plotWidth: number = PLOT_WIDTH,
): CSSProperties {
  const center = PADDING.left + (plotWidth / Math.max(count, 1)) * (index + 0.5);
  const percent = (center / width) * 100;
  if (percent < 22) return { left: `${percent}%` };
  if (percent > 78) return { right: `${100 - percent}%` };
  return { left: `${percent}%`, transform: 'translateX(-50%)' };
}

/**
 * Konteynerning haqiqiy kengligi. SVG shu kenglikda chiziladi — `viewBox`
 * cho'zilganda (`preserveAspectRatio="none"`) o'q yozuvlari ham cho'zilib
 * ketardi.
 */
export function useWidth<T extends HTMLElement>(fallback: number): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export function TrendChart({
  points,
  currency,
  incomeLabel = 'Kirim',
  expenseLabel = 'Chiqim',
}: {
  points: readonly TrendPoint[];
  currency: string;
  incomeLabel?: string;
  expenseLabel?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [host, width] = useWidth<HTMLDivElement>(SIZE.width);

  if (points.length === 0) {
    return <p className="viz__empty">Bu davr uchun ma’lumot yo‘q</p>;
  }

  const W = Math.max(width, 280);
  const plotWidth = W - PADDING.left - PADDING.right;
  const totalIncome = points.reduce((sum, point) => sum + point.incomeMinor, 0);
  const totalExpense = points.reduce((sum, point) => sum + point.expenseMinor, 0);

  const maxValue = niceCeil(
    points.reduce((max, point) => Math.max(max, point.incomeMinor, point.expenseMinor), 0),
  );
  const scale = (value: number): number => (value / maxValue) * PLOT_HEIGHT;
  const slotWidth = plotWidth / points.length;
  const barWidth = Math.max(2, Math.min(14, (slotWidth - GAP * 3) / 2));
  const labelEvery = Math.ceil(points.length / Math.max(3, Math.floor(plotWidth / 64)));
  const active = hovered !== null ? points[hovered] : null;
  const anchor = hovered === null ? undefined : tooltipAnchor(hovered, points.length, W, plotWidth);

  return (
    <div className="viz">
      <div className="viz-legend">
        <span className="viz-legend__item">
          <span className="viz-legend__swatch viz-legend__swatch--income" />
          <span>{incomeLabel}</span>
          <strong className="viz-legend__total">{compact(totalIncome, currency)}</strong>
        </span>
        <span className="viz-legend__item">
          <span className="viz-legend__swatch viz-legend__swatch--expense" />
          <span>{expenseLabel}</span>
          <strong className="viz-legend__total">{compact(totalExpense, currency)}</strong>
        </span>
        <span className="viz-legend__item viz-legend__item--net">
          <span>Sof</span>
          <strong className="viz-legend__total">{compact(totalIncome - totalExpense, currency)}</strong>
        </span>
      </div>

      <div className="viz-host" ref={host}>
      <svg
        className="viz-svg"
        width={W}
        height={SIZE.height}
        viewBox={`0 0 ${W} ${SIZE.height}`}
        role="img"
        aria-label={`${incomeLabel} va ${expenseLabel} dinamikasi`}
      >
        {Array.from({ length: 5 }, (_, i) => {
          const value = (maxValue / 4) * i;
          const y = PADDING.top + PLOT_HEIGHT - scale(value);
          return (
            <g key={i}>
              <line className="viz-grid" x1={PADDING.left} x2={W - PADDING.right} y1={y} y2={y} />
              <text className="viz-axis-label" x={PADDING.left - 8} y={y + 4} textAnchor="end">
                {compact(value, currency)}
              </text>
            </g>
          );
        })}

        {points.map((point, index) => {
          const slotStart = PADDING.left + slotWidth * index;
          const center = slotStart + slotWidth / 2;
          const incomeHeight = point.incomeMinor > 0 ? Math.max(scale(point.incomeMinor), 2) : 0;
          const expenseHeight = point.expenseMinor > 0 ? Math.max(scale(point.expenseMinor), 2) : 0;

          const dimmed = hovered !== null && hovered !== index;
          return (
            <g key={point.key} className={dimmed ? 'viz-dim' : undefined}>
              {hovered === index ? (
                <rect className="viz-band" x={slotStart} y={PADDING.top} width={slotWidth} height={PLOT_HEIGHT} rx={6} />
              ) : null}
              {incomeHeight > 0 ? (
                <path
                  className="viz-bar viz-bar--income"
                  d={barPath(
                    center - barWidth - GAP / 2,
                    PADDING.top + PLOT_HEIGHT - incomeHeight,
                    barWidth,
                    incomeHeight,
                  )}
                />
              ) : null}
              {expenseHeight > 0 ? (
                <path
                  className="viz-bar viz-bar--expense"
                  d={barPath(center + GAP / 2, PADDING.top + PLOT_HEIGHT - expenseHeight, barWidth, expenseHeight)}
                />
              ) : null}

              {/* Ko'rsatkichdan kengroq "sezgir" maydon */}
              <rect
                className="viz-hit"
                x={slotStart}
                y={PADDING.top}
                width={slotWidth}
                height={PLOT_HEIGHT}
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
              />

              {index % labelEvery === 0 ||
              (index === points.length - 1 && index % labelEvery >= Math.ceil(labelEvery / 2)) ? (
                <text className="viz-axis-label" x={center} y={SIZE.height - 8} textAnchor="middle">
                  {formatShort(point.key)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      </div>

      {active ? (
        <div className="viz-tooltip" role="tooltip" style={anchor}>
          <div className="viz-tooltip__title">{formatHuman(active.key)}</div>
          <div className="viz-tooltip__row">
            <span className="viz-legend__swatch viz-legend__swatch--income" />
            <span>{incomeLabel}: </span>
            <strong>{formatMinor(active.incomeMinor, currency, { maxDecimals: 0 })}</strong>
          </div>
          <div className="viz-tooltip__row">
            <span className="viz-legend__swatch viz-legend__swatch--expense" />
            <span>{expenseLabel}: </span>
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

/**
 * Qoldiq tarixi — har kun oxiridagi qoldiq.
 *
 * Nol chizig'i har doim ko'rinadi: manfiy qoldiq pastga tushadi, shunda
 * «minusga tushib ketgan kun» ko'zga darhol tashlanadi. Oxirgi kun urg'u
 * rangida — u hozirgi holat.
 */
export function BalanceHistory({
  points,
  currency,
}: {
  points: readonly { date: string; balanceMinor: number }[];
  currency: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);

  if (points.length === 0) {
    return <p className="viz__empty">Bu davrda harakat bo‘lmagan</p>;
  }

  const values = points.map((point) => point.balanceMinor);
  const top = niceCeil(Math.max(0, ...values));
  const bottom = -niceCeil(Math.max(0, ...values.map((value) => -value)));
  const span = top - bottom || 1;

  const y = (value: number): number => PADDING.top + PLOT_HEIGHT - ((value - bottom) / span) * PLOT_HEIGHT;
  const zero = y(0);
  const slotWidth = PLOT_WIDTH / points.length;
  const barWidth = Math.max(2, Math.min(22, slotWidth * 0.6));
  const labelEvery = Math.ceil(points.length / 10);
  const active = hovered !== null ? points[hovered] : null;
  const anchor = hovered === null ? undefined : tooltipAnchor(hovered, points.length);

  return (
    <div className="viz">
      <svg
        className="viz-svg"
        viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Qoldiq tarixi"
      >
        {[top, (top + bottom) / 2, bottom].map((value, index) => (
          <g key={index}>
            <line className="viz-grid" x1={PADDING.left} x2={SIZE.width - PADDING.right} y1={y(value)} y2={y(value)} />
            <text className="viz-axis-label" x={PADDING.left - 8} y={y(value) + 4} textAnchor="end">
              {compact(value, currency)}
            </text>
          </g>
        ))}

        {points.map((point, index) => {
          const center = PADDING.left + slotWidth * index + slotWidth / 2;
          const value = y(point.balanceMinor);
          const height = Math.max(Math.abs(value - zero), 1.5);
          const last = index === points.length - 1;
          return (
            <g key={point.date}>
              <rect
                className={`viz-hist${last ? ' viz-hist--last' : ''}${point.balanceMinor < 0 ? ' viz-hist--negative' : ''}`}
                x={center - barWidth / 2}
                y={Math.min(value, zero)}
                width={barWidth}
                height={height}
                rx={2}
              />
              <rect
                className="viz-hit"
                x={PADDING.left + slotWidth * index}
                y={PADDING.top}
                width={slotWidth}
                height={PLOT_HEIGHT}
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
              />
              {index % labelEvery === 0 || last ? (
                <text className="viz-axis-label" x={center} y={SIZE.height - 8} textAnchor="middle">
                  {formatShort(point.date)}
                </text>
              ) : null}
            </g>
          );
        })}

        <line className="viz-zero" x1={PADDING.left} x2={SIZE.width - PADDING.right} y1={zero} y2={zero} />
      </svg>

      {active ? (
        <div className="viz-tooltip" role="tooltip" style={anchor}>
          <div className="viz-tooltip__title">{formatHuman(active.date)}</div>
          <div className="viz-tooltip__row">
            <strong>{formatMinor(active.balanceMinor, currency, { withSymbol: true })}</strong>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Ikki davrni yonma-yon taqqoslash. Nuqtalar TARTIB bo'yicha juftlanadi:
 * joriy davrning birinchi oyi oldingi davrning birinchi oyi bilan — davrlar
 * uzunligi bir xil bo'lgani uchun bu to'g'ri taqqoslash beradi.
 */
export function CompareChart({
  current,
  previous,
  currency,
  currentLabel = 'Joriy davr',
  previousLabel = 'Oldingi davr',
}: {
  current: readonly { key: string; valueMinor: number }[];
  previous: readonly { key: string; valueMinor: number }[];
  currency: string;
  currentLabel?: string;
  previousLabel?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);

  if (current.length === 0) {
    return <p className="viz__empty">Bu davr uchun ma’lumot yo‘q</p>;
  }

  const pairs = current.map((point, index) => ({
    key: point.key,
    now: point.valueMinor,
    then: previous[index]?.valueMinor ?? 0,
  }));

  const top = niceCeil(Math.max(0, ...pairs.flatMap((p) => [p.now, p.then])));
  const bottom = -niceCeil(Math.max(0, ...pairs.flatMap((p) => [-p.now, -p.then])));
  const span = top - bottom || 1;
  const y = (value: number): number => PADDING.top + PLOT_HEIGHT - ((value - bottom) / span) * PLOT_HEIGHT;
  const zero = y(0);

  const slotWidth = PLOT_WIDTH / pairs.length;
  const barWidth = Math.max(4, Math.min(26, slotWidth / 2 - GAP));
  const labelEvery = Math.ceil(pairs.length / 12);
  const active = hovered !== null ? pairs[hovered] : null;
  const anchor = hovered === null ? undefined : tooltipAnchor(hovered, pairs.length);

  return (
    <div className="viz">
      <div className="viz-legend">
        <span className="viz-legend__item">
          <span className="viz-legend__swatch viz-legend__swatch--previous" />
          <span>{previousLabel}</span>
        </span>
        <span className="viz-legend__item">
          <span className="viz-legend__swatch viz-legend__swatch--current" />
          <span>{currentLabel}</span>
        </span>
      </div>

      <svg
        className="viz-svg"
        viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${currentLabel} va ${previousLabel} taqqoslashi`}
      >
        {[top, (top + bottom) / 2, bottom].map((value, index) => (
          <g key={index}>
            <line className="viz-grid" x1={PADDING.left} x2={SIZE.width - PADDING.right} y1={y(value)} y2={y(value)} />
            <text className="viz-axis-label" x={PADDING.left - 8} y={y(value) + 4} textAnchor="end">
              {compact(value, currency)}
            </text>
          </g>
        ))}

        {pairs.map((pair, index) => {
          const center = PADDING.left + slotWidth * index + slotWidth / 2;
          const bar = (value: number, x: number, className: string) => {
            const edge = y(value);
            return (
              <rect
                className={className}
                x={x}
                y={Math.min(edge, zero)}
                width={barWidth}
                height={Math.max(Math.abs(edge - zero), 1.5)}
                rx={3}
              />
            );
          };
          return (
            <g key={pair.key}>
              {bar(pair.then, center - barWidth - GAP / 2, 'viz-pair viz-pair--previous')}
              {bar(pair.now, center + GAP / 2, 'viz-pair viz-pair--current')}
              <rect
                className="viz-hit"
                x={PADDING.left + slotWidth * index}
                y={PADDING.top}
                width={slotWidth}
                height={PLOT_HEIGHT}
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
              />
              {index % labelEvery === 0 || index === pairs.length - 1 ? (
                <text className="viz-axis-label" x={center} y={SIZE.height - 8} textAnchor="middle">
                  {formatShort(pair.key)}
                </text>
              ) : null}
            </g>
          );
        })}

        <line className="viz-zero" x1={PADDING.left} x2={SIZE.width - PADDING.right} y1={zero} y2={zero} />
      </svg>

      {active ? (
        <div className="viz-tooltip" role="tooltip" style={anchor}>
          <div className="viz-tooltip__title">{formatHuman(active.key)}</div>
          <div className="viz-tooltip__row">
            <span className="viz-legend__swatch viz-legend__swatch--current" />
            <span>{currentLabel}: </span>
            <strong>{formatMinor(active.now, currency, { maxDecimals: 0 })}</strong>
          </div>
          <div className="viz-tooltip__row">
            <span className="viz-legend__swatch viz-legend__swatch--previous" />
            <span>{previousLabel}: </span>
            <strong>{formatMinor(active.then, currency, { maxDecimals: 0 })}</strong>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function BarList({
  items,
  currency,
  limit = 8,
  emptyText = 'Ma’lumot yo‘q',
  variant = 'income',
}: {
  items: readonly NamedTotal[];
  currency: string;
  limit?: number;
  emptyText?: string;
  /** Chiqim kesimlari boshqa rangda — kirim bilan yonma-yon turganda ajralsin. */
  variant?: 'income' | 'expense';
}) {
  if (items.length === 0) return <p className="viz__empty">{emptyText}</p>;

  const visible = items.slice(0, limit);
  const rest = items.slice(limit);

  // Ortiqcha qatorlar yangi ranglarga bo'linmaydi — «Boshqalar» ga yig'iladi.
  const rows =
    rest.length > 0
      ? [
          ...visible,
          {
            id: '__other__',
            name: `Boshqalar (${rest.length})`,
            totalMinor: rest.reduce((sum, item) => sum + item.totalMinor, 0),
          },
        ]
      : visible;

  const max = rows.reduce((value, item) => Math.max(value, Math.abs(item.totalMinor)), 0) || 1;

  return (
    <div className="viz-barlist">
      {rows.map((item) => (
        <div className="barlist__row" key={item.id}>
          <div className="barlist__head">
            <span className="barlist__name" title={item.name}>
              {item.name}
            </span>
            <span className="barlist__value">{formatMinor(item.totalMinor, currency, { maxDecimals: 0 })}</span>
          </div>
          <div className="barlist__track">
            <div
              className={`barlist__fill barlist__fill--${variant}`}
              style={{ width: `${Math.max((Math.abs(item.totalMinor) / max) * 100, 1)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Mini-grafik: bitta qator, o'qsiz. Davr ichidagi shakl ko'rinadi, aniq
 * qiymat esa kartaning o'zida. Oxirgi nuqta ajratib qo'yiladi — u «bugun».
 */
export function Sparkline({
  values,
  tone = 'accent',
}: {
  values: readonly number[];
  tone?: 'income' | 'expense' | 'accent';
}) {
  if (values.length < 2) return null;
  const w = 120;
  const h = 36;
  const pad = 4;
  const min = Math.min(0, ...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number): number => pad + ((w - pad * 2) * i) / (values.length - 1);
  const y = (v: number): number => pad + (h - pad * 2) * (1 - (v - min) / span);
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  const area = `${line} L ${x(last).toFixed(1)} ${y(min).toFixed(1)} L ${x(0).toFixed(1)} ${y(min).toFixed(1)} Z`;
  return (
    <svg className={`spark spark--${tone}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path className="spark__area" d={area} />
      <path className="spark__line" d={line} />
      <circle className="spark__dot" cx={x(last)} cy={y(values[last] ?? 0)} r={4} />
    </svg>
  );
}

export function StatTile({
  label,
  valueMinor,
  currency,
  text,
  deltaPercent,
  inverse,
  hint,
  spark,
  tone,
}: {
  spark?: readonly number[];
  tone?: 'income' | 'expense' | 'accent';
  label: string;
  valueMinor?: number;
  currency?: string;
  text?: string;
  deltaPercent?: number | null;
  inverse?: boolean;
  hint?: string;
}) {
  const value = text ?? formatMinor(valueMinor ?? 0, currency ?? 'UZS', { maxDecimals: 0 });

  let delta: ReactNodeLike = null;
  if (deltaPercent !== undefined && deltaPercent !== null) {
    const rounded = Math.round(deltaPercent * 10) / 10;
    const good = inverse ? rounded <= 0 : rounded >= 0;
    const arrow = rounded > 0 ? '▲' : rounded < 0 ? '▼' : '■';
    delta = (
      <span
        className={`stat__delta ${good ? 'stat__delta--good' : 'stat__delta--bad'}`}
        title="Oldingi davrga nisbatan"
      >
        {arrow} {Math.abs(rounded).toFixed(1).replace('.', ',')}%
      </span>
    );
  }

  return (
    <div className="stat">
      <span className="stat__label">{label}</span>
      <strong className="stat__value">{value}</strong>
      <div className="stat__foot">
        {delta}
        {hint ? <span className="stat__hint">{hint}</span> : null}
        {spark ? <Sparkline values={spark} {...(tone ? { tone } : {})} /> : null}
      </div>
    </div>
  );
}

type ReactNodeLike = React.ReactElement | null;

/**
 * «Oldin → hozir» ro'yxati (dumbbell).
 *
 * Oddiy ustun ro'yxati faqat «qancha» ni aytadi. Bu yerda har qator ikkita
 * nuqta: oldingi davr va joriy davr, orasi chiziq bilan bog'langan. Shunda
 * «qaysi nuqta o'sdi, qaysi biri tushdi» degan savol bir qarashda ko'rinadi.
 *
 * Bitta rangning ikki qadami ishlatiladi — bu identifikatsiya emas, bir
 * o'lchovning ikki holati. Ikkala summa ham matnda yozilgani uchun rang
 * yagona ajratuvchi belgi bo'lib qolmaydi.
 */
export function ChangeList({
  current,
  previous,
  currency,
  limit = 7,
  emptyText = 'Ma’lumot yo‘q',
  nowLabel = 'Joriy davr',
  thenLabel = 'Oldingi davr',
  inverse = false,
}: {
  current: readonly NamedTotal[];
  previous: readonly NamedTotal[];
  currency: string;
  limit?: number;
  emptyText?: string;
  nowLabel?: string;
  thenLabel?: string;
  /** Chiqim uchun: o'sish yaxshi emas. */
  inverse?: boolean;
}) {
  const before = new Map(previous.map((item) => [item.id, item.totalMinor]));
  const seen = new Set(current.map((item) => item.id));

  const rows = [
    ...current.map((item) => ({ id: item.id, name: item.name, now: item.totalMinor, then: before.get(item.id) ?? 0 })),
    // Yo'qolib qolganlar ham qoladi: nol bo'lib ketgani muhim xabar.
    ...previous
      .filter((item) => !seen.has(item.id))
      .map((item) => ({ id: item.id, name: item.name, now: 0, then: item.totalMinor })),
  ]
    .sort((a, b) => Math.max(b.now, b.then) - Math.max(a.now, a.then))
    .slice(0, limit);

  if (rows.length === 0) return <p className="viz__empty">{emptyText}</p>;

  const max = rows.reduce((value, row) => Math.max(value, row.now, row.then), 0) || 1;
  const pct = (value: number): number => Math.max(0, Math.min(100, (value / max) * 100));

  return (
    <div className="viz-change">
      <div className="viz-legend">
        <span className="viz-legend__item">
          <span className="viz-legend__swatch viz-legend__swatch--hollow" />
          <span>{thenLabel}</span>
        </span>
        <span className="viz-legend__item">
          <span className="viz-legend__swatch viz-legend__swatch--current" />
          <span>{nowLabel}</span>
        </span>
      </div>

      {rows.map((row) => {
        const delta = row.now - row.then;
        const percentText =
          row.then > 0 ? `${delta > 0 ? '+' : ''}${((delta / row.then) * 100).toFixed(0)}%` : row.now > 0 ? 'yangi' : '—';
        const good = inverse ? delta <= 0 : delta >= 0;
        const nowPct = pct(row.now);
        const thenPct = pct(row.then);

        return (
          <div className="change__row" key={row.id}>
            <div className="change__head">
              <span className="change__name" title={row.name}>
                {row.name}
              </span>
              <span className="change__values">
                <span className="change__then">{formatMinor(row.then, currency, { maxDecimals: 0 })}</span>
                <span className="change__arrow">→</span>
                <strong>{formatMinor(row.now, currency, { maxDecimals: 0 })}</strong>
                {delta === 0 ? null : (
                  <span className={`change__delta ${good ? 'change__delta--good' : 'change__delta--bad'}`}>
                    {percentText}
                  </span>
                )}
              </span>
            </div>
            <div className="change__track">
              <span
                className="change__link"
                style={{ left: `${Math.min(nowPct, thenPct)}%`, width: `${Math.abs(nowPct - thenPct)}%` }}
              />
              <span className="change__dot change__dot--then" style={{ left: `${thenPct}%` }} />
              <span className="change__dot change__dot--now" style={{ left: `${nowPct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
