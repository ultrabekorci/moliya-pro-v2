'use client';

/**
 * Hisobotlar — chuqur tahlil va hujjat.
 *
 * Dashboard «hozir qanday ahvol» ni ko'rsatadi; bu sahifa esa:
 *  - davrlarni solishtiradi (shu davr, oldingi davr, o'tgan yilning shu davri);
 *  - firma, savdo nuqtasi va kategoriyalarni OYLAR kesimida beradi;
 *  - qatorni bosganda o'sha yozuvlar ro'yxatini ochadi;
 *  - firma kartochkasini ko'rsatadi;
 *  - Excel (.xlsx, bir nechta varaq) va PDF (chop etish) beradi.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { call, errorMessage } from '@/lib/api';
import { downloadXlsx } from '@/lib/xlsx-writer';
import type { XlsxCell, XlsxSheet } from '@/lib/xlsx-writer';
import { useApp, useToast } from '@/components/providers';
import { CompareChart, compact } from '@/components/charts';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { Button, EmptyState, Select, Spinner } from '@/components/ui';
import { formatHuman, formatShort, previousPeriod, resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { formatMinor, minorToMajor } from '@/shared/money';
import type { ReportResult } from '@/shared/api';
import type { SliceTrend } from '@/shared/stats';
import type { DashboardStats, DateRange, NamedTotal } from '@/shared/types';
import { DeltaPill, ShareList } from '../dashboard/widgets';

/** Oylar kesimidagi jadval nimani ko'rsatadi. */
type SliceKind = 'firms' | 'points' | 'categories';
type TrendMetric = 'incomeMinor' | 'expenseMinor' | 'profitMinor';

const TREND_METRICS: { id: TrendMetric; label: string }[] = [
  { id: 'incomeMinor', label: 'Kirim' },
  { id: 'expenseMinor', label: 'Chiqim' },
  { id: 'profitMinor', label: 'Foyda' },
];

const SLICES: { id: SliceKind; name: string; icon: IconName }[] = [
  { id: 'firms', name: 'Firmalar', icon: 'building' },
  { id: 'points', name: 'Savdo nuqtalari', icon: 'store' },
  { id: 'categories', name: 'Chiqim kategoriyalari', icon: 'tag' },
];

const PERIOD_TABS: { preset: PeriodPreset; label: string }[] = [
  { preset: 'this_month', label: 'Oy' },
  { preset: 'this_quarter', label: 'Chorak' },
  { preset: 'this_year', label: 'Yil' },
  { preset: 'custom', label: 'Boshqa' },
];

function percentText(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1).replace('.', ',')}%`;
}

function growth(now: number, then: number): number | null {
  return then === 0 ? null : ((now - then) / Math.abs(then)) * 100;
}

function marginOf(profit: number, income: number): number | null {
  return income > 0 ? (profit / income) * 100 : null;
}

/** `2026-02-29` → `2025-02-28`: bir yil oldingi sana (oy oxiri saqlanadi). */
function yearBefore(iso: string): string {
  const year = Number(iso.slice(0, 4)) - 1;
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${iso.slice(5, 7)}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

function monthRange(period: string): DateRange {
  if (period.length === 4) return { start: `${period}-01-01`, end: `${period}-12-31` };
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${period}-01`, end: `${period}-${String(last).padStart(2, '0')}` };
}

interface Totals {
  incomeMinor: number;
  expenseMinor: number;
  profitMinor: number;
}

export default function ReportsPage() {
  const app = useApp();
  const { toast } = useToast();

  const [slice, setSlice] = useState<SliceKind>('firms');
  const [metric, setMetric] = useState<TrendMetric>('profitMinor');
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [customStart, setCustomStart] = useState(app.today);
  const [customEnd, setCustomEnd] = useState(app.today);
  const [firmId, setFirmId] = useState('');
  const [pointId, setPointId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [lastYear, setLastYear] = useState<DashboardStats | null>(null);
  const [range, setRange] = useState<DateRange | null>(null);
  const [previousRange, setPreviousRange] = useState<DateRange | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const resolved = resolvePeriod(preset, app.today, { start: customStart, end: customEnd });
    const previous = previousPeriod(preset, resolved, app.today);
    const yearAgo = { start: yearBefore(resolved.start), end: yearBefore(resolved.end) };
    setRange(resolved);
    setPreviousRange(previous);
    const filters = { firmId: firmId || null, pointId: pointId || null, accountId: accountId || null };
    try {
      const [data, ago] = await Promise.all([
        call('tx.report', { range: resolved, previousRange: previous, ...filters }),
        // O'tgan yilning shu davri — solishtirish uchun. Xato bo'lsa ustun bo'sh qoladi.
        call('tx.report', { range: yearAgo, previousRange: yearAgo, ...filters })
          .then((r) => r.stats)
          .catch(() => null),
      ]);
      setResult(data);
      setLastYear(ago);
    } catch (caught) {
      setError(errorMessage(caught));
      toast(errorMessage(caught), 'error');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [preset, customStart, customEnd, firmId, pointId, accountId, app.today, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!app.allowed('dashboard', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" />;
  }

  const currency = result?.baseCurrency ?? app.baseCurrency;
  const stats = result?.stats ?? null;
  const report = result?.firmReport ?? null;
  const trend = result?.trendReport ?? null;
  const money = (minor: number): string => formatMinor(minor, currency, { maxDecimals: 0 });
  const short = (minor: number): string => compact(minor, currency);
  const rangeLabel = (value: DateRange | null): string =>
    value ? `${formatHuman(value.start)} — ${formatHuman(value.end)}` : '';
  const rangeText = rangeLabel(range);
  const hasFilter = firmId !== '' || pointId !== '' || accountId !== '';

  const periodLabel = (period: string, periods: readonly string[]): string => {
    const oneYear = new Set(periods.map((item) => item.slice(0, 4))).size <= 1;
    return period.length === 4 || oneYear
      ? formatShort(period)
      : `${formatShort(period)} ${period.slice(2, 4)}`;
  };

  /** Yozuvlar ro'yxatiga havola — hisobotdagi raqam ortidagi tranzaksiyalar. */
  const drillHref = (params: Record<string, string | undefined>, span: DateRange | null = range): string => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    if (span) {
      query.set('start', span.start);
      query.set('end', span.end);
    }
    return `/transactions?${query.toString()}`;
  };

  // --- Davrlar solishtiruvi --------------------------------------------------

  const columns: { key: string; title: string; span: DateRange | null; totals: Totals | null }[] = stats
    ? [
        { key: 'now', title: 'Shu davr', span: range, totals: stats.current },
        { key: 'prev', title: 'Oldingi davr', span: previousRange, totals: stats.previous },
        {
          key: 'year',
          title: 'O‘tgan yil shu davr',
          span: range ? { start: yearBefore(range.start), end: yearBefore(range.end) } : null,
          totals: lastYear?.current ?? null,
        },
      ]
    : [];

  const compareRows: { key: keyof Totals | 'margin'; label: string; inverse?: boolean }[] = [
    { key: 'incomeMinor', label: 'Kirim' },
    { key: 'expenseMinor', label: 'Chiqim', inverse: true },
    { key: 'profitMinor', label: 'Sof foyda' },
    { key: 'margin', label: 'Marja' },
  ];

  const valueOf = (totals: Totals, key: keyof Totals | 'margin'): number | null =>
    key === 'margin' ? marginOf(totals.profitMinor, totals.incomeMinor) : totals[key];

  // --- Excel -----------------------------------------------------------------

  const major = (minor: number): XlsxCell => ({ value: minorToMajor(minor, currency), format: 'money' });
  const majorBold = (minor: number): XlsxCell => ({
    value: minorToMajor(minor, currency),
    format: 'money',
    bold: true,
  });
  const bold = (text: string): XlsxCell => ({ text, bold: true });
  const pct = (value: number | null, strong = false): XlsxCell =>
    value === null ? '—' : { value: value / 100, format: 'percent', bold: strong };

  const sliceSheet = (name: string, slice: SliceTrend): XlsxSheet => ({
    name,
    widths: [28, ...slice.periods.map(() => 14), 16],
    rows: [
      [bold(name), ...slice.periods.map((period) => bold(periodLabel(period, slice.periods))), bold('Jami')],
      ...slice.rows.map((row) => [row.name, ...row.values.map(major), majorBold(row.totalMinor)]),
      [
        bold('Jami'),
        ...slice.periods.map((_, index) =>
          majorBold(slice.rows.reduce((sum, row) => sum + (row.values[index] ?? 0), 0)),
        ),
        majorBold(slice.rows.reduce((sum, row) => sum + row.totalMinor, 0)),
      ],
    ],
  });

  const filterText = [
    firmId ? `Firma: ${app.catalog.firms.find((f) => f.id === firmId)?.name ?? ''}` : 'Barcha firmalar',
    pointId ? `Nuqta: ${app.catalog.points.find((p) => p.id === pointId)?.name ?? ''}` : 'Barcha nuqtalar',
    accountId ? `Kassa: ${app.accountById(accountId)?.name ?? ''}` : 'Barcha kassalar',
  ].join(' · ');

  const exportExcel = (): void => {
    if (!stats || !result) return;
    const sheets: XlsxSheet[] = [
      {
        name: 'Solishtirish',
        widths: [22, 26, 26, 26],
        rows: [
          [bold(app.organization.name)],
          [`Davr: ${rangeText}`, `Valyuta: ${currency}`],
          [filterText],
          [],
          [
            bold('Ko‘rsatkich'),
            ...columns.map((column) => bold(`${column.title} (${rangeLabel(column.span)})`)),
          ],
          ...compareRows.map((row) => [
            row.label,
            ...columns.map((column): XlsxCell => {
              if (!column.totals) return null;
              const value = valueOf(column.totals, row.key);
              if (value === null) return '—';
              return row.key === 'margin' ? pct(value) : major(value);
            }),
          ]),
        ],
      },
    ];
    if (report) {
      sheets.push({
        name: 'Firmalar',
        widths: [26, 16, 16, 16, 16, 16, 10],
        rows: [
          [
            bold('Firma'),
            bold('Kirim'),
            bold('Bevosita chiqim'),
            bold('Umumiy chiqim'),
            bold('Jami chiqim'),
            bold('Foyda'),
            bold('Marja'),
          ],
          ...report.columns
            .filter((column) => column.incomeMinor !== 0 || column.expenseMinor !== 0)
            .map((column) => [
              column.name,
              major(column.incomeMinor),
              major(column.directExpenseMinor),
              major(column.sharedExpenseMinor),
              major(column.expenseMinor),
              major(column.profitMinor),
              pct(column.marginPercent),
            ]),
          [
            bold('Jami'),
            majorBold(report.total.incomeMinor),
            majorBold(report.total.directExpenseMinor),
            majorBold(report.total.sharedExpenseMinor),
            majorBold(report.total.expenseMinor),
            majorBold(report.total.profitMinor),
            pct(report.total.marginPercent, true),
          ],
        ],
      });
    }
    if (trend && trend.periods.length > 0) {
      for (const item of TREND_METRICS) {
        sheets.push({
          name: `Dinamika - ${item.label}`,
          widths: [26, ...trend.periods.map(() => 14), 16],
          rows: [
            [
              bold('Firma'),
              ...trend.periods.map((period) => bold(periodLabel(period, trend.periods))),
              bold('Jami'),
            ],
            ...trend.rows
              .filter((row) => row[item.id].some((value) => value !== 0))
              .map((row) => [
                row.name,
                ...row[item.id].map(major),
                majorBold(row[item.id].reduce((sum, value) => sum + value, 0)),
              ]),
            [
              bold('Jami'),
              ...trend.total[item.id].map(majorBold),
              majorBold(trend.total[item.id].reduce((sum, value) => sum + value, 0)),
            ],
          ],
        });
      }
    }
    if (stats.trend.length > 0) {
      sheets.push({
        name: 'Kunlik',
        widths: [14, 16, 16, 16],
        rows: [
          [bold('Kun'), bold('Kirim'), bold('Chiqim'), bold('Sof foyda')],
          ...stats.trend.map((point) => [
            point.key,
            major(point.incomeMinor),
            major(point.expenseMinor),
            major(point.incomeMinor - point.expenseMinor),
          ]),
          [
            bold('Jami'),
            majorBold(stats.current.incomeMinor),
            majorBold(stats.current.expenseMinor),
            majorBold(stats.current.profitMinor),
          ],
        ],
      });
    }
    sheets.push(sliceSheet('Savdo nuqtalari', result.pointTrend));
    sheets.push(sliceSheet('Chiqim kategoriyalari', result.categoryTrend));
    downloadXlsx(`hisobot-${range?.start ?? ''}-${range?.end ?? ''}.xlsx`, sheets);
  };

  // --- Ko'rinishlar ----------------------------------------------------------

  const firmColumn =
    firmId && report ? (report.columns.find((column) => column.id === firmId) ?? null) : null;
  const firmTrendRow = firmId && trend ? (trend.rows.find((row) => row.id === firmId) ?? null) : null;

  const renderMatrix = (slice: SliceTrend, sliceKind: 'points' | 'categories') => {
    const previousMap = new Map(
      (sliceKind === 'points' ? (stats?.previousByPoint ?? []) : (stats?.previousByCategory ?? [])).map(
        (row) => [row.id, row.totalMinor],
      ),
    );
    const grand = slice.rows.reduce((sum, row) => sum + row.totalMinor, 0);
    const peak = slice.rows.reduce((max, row) => Math.max(max, ...row.values.map(Math.abs)), 0) || 1;
    const drillKey = sliceKind === 'points' ? 'point' : 'category';
    const drillKind = sliceKind === 'points' ? 'income' : 'expense';
    const tint = sliceKind === 'points' ? 'var(--viz-income)' : 'var(--viz-expense)';

    if (slice.rows.length === 0) return <EmptyState title="Bu davrda ma’lumot yo‘q" />;

    return (
      <div className="table-wrap">
        <table className="table matrix-table">
          <thead>
            <tr>
              <th>{sliceKind === 'points' ? 'Savdo nuqtasi' : 'Kategoriya'}</th>
              {slice.periods.map((period) => (
                <th key={period} className="align-right">
                  {periodLabel(period, slice.periods)}
                </th>
              ))}
              <th className="align-right">Jami</th>
              <th className="align-right">Ulush</th>
              <th className="align-right">O‘zgarish</th>
            </tr>
          </thead>
          <tbody>
            {slice.rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <Link
                    className="matrix-table__name"
                    href={drillHref({ kind: drillKind, [drillKey]: row.id, firm: firmId || undefined })}
                  >
                    {row.name}
                    <Icon name="arrowUp" size={13} />
                  </Link>
                </td>
                {row.values.map((value, index) => {
                  const period = slice.periods[index]!;
                  return (
                    <td
                      key={period}
                      className="align-right"
                      style={
                        value > 0
                          ? {
                              background: `color-mix(in srgb, ${tint} ${((value / peak) * 22).toFixed(1)}%, transparent)`,
                            }
                          : undefined
                      }
                    >
                      {value === 0 ? (
                        <span className="matrix-table__zero">—</span>
                      ) : (
                        <Link
                          className="matrix-table__cell"
                          href={drillHref({ kind: drillKind, [drillKey]: row.id }, monthRange(period))}
                        >
                          {short(value)}
                        </Link>
                      )}
                    </td>
                  );
                })}
                <td className="align-right">
                  <strong>{money(row.totalMinor)}</strong>
                </td>
                <td className="align-right">
                  {percentText(grand > 0 ? (row.totalMinor / grand) * 100 : null)}
                </td>
                <td className="align-right">
                  <DeltaPill
                    percent={growth(row.totalMinor, previousMap.get(row.id) ?? 0)}
                    {...(sliceKind === 'categories' ? { inverse: true } : {})}
                  />
                </td>
              </tr>
            ))}
            <tr className="table-total">
              <td>Jami</td>
              {slice.periods.map((period, index) => (
                <td key={period} className="align-right">
                  {short(slice.rows.reduce((sum, row) => sum + (row.values[index] ?? 0), 0))}
                </td>
              ))}
              <td className="align-right">{money(grand)}</td>
              <td className="align-right">100%</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="reports">
      {/* Faqat chop etishda (PDF) ko'rinadigan hujjat sarlavhasi. */}
      <div className="print-header">
        <strong>{app.organization.name}</strong>
        <span>
          Moliyaviy hisobot
          {firmColumn ? ` · ${firmColumn.name}` : ''} · {rangeText} · {currency}
        </span>
        <span>Tayyorlangan: {formatHuman(app.today)}</span>
      </div>

      <div className="page-head">
        <div>
          <h1 className="page-head__title">Hisobotlar</h1>
          <p className="page-head__sub">{rangeText}</p>
        </div>
        <div className="page-head__right">
          <Button size="small" onClick={exportExcel} disabled={!stats}>
            <Icon name="arrowDown" size={15} />
            Excel
          </Button>
          <Button size="small" variant="primary" onClick={() => window.print()} disabled={!stats}>
            <Icon name="arrowDown" size={15} />
            PDF
          </Button>
        </div>
      </div>

      <div className="report-filters">
        <div className="segmented" role="tablist" aria-label="Davr">
          {PERIOD_TABS.map((item) => (
            <button
              key={item.preset}
              type="button"
              role="tab"
              aria-selected={preset === item.preset}
              className={`segmented__item${preset === item.preset ? ' segmented__item--active' : ''}`}
              onClick={() => setPreset(item.preset)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {preset === 'custom' ? (
          <span className="report-filters__dates">
            <input
              className="input input--compact"
              type="date"
              aria-label="Boshlanish sanasi"
              value={customStart}
              onChange={(event) => setCustomStart(event.target.value)}
            />
            <span>—</span>
            <input
              className="input input--compact"
              type="date"
              aria-label="Tugash sanasi"
              value={customEnd}
              onChange={(event) => setCustomEnd(event.target.value)}
            />
          </span>
        ) : null}
        <span className="report-filters__selects">
          <Select
            compact
            value={firmId}
            onChange={setFirmId}
            placeholder="Barcha firmalar"
            options={app.catalog.firms.filter((f) => f.active).map((f) => ({ value: f.id, label: f.name }))}
          />
          <Select
            compact
            value={pointId}
            onChange={setPointId}
            placeholder="Barcha nuqtalar"
            options={app.catalog.points.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name }))}
          />
          <Select
            compact
            value={accountId}
            onChange={setAccountId}
            placeholder="Barcha kassalar"
            options={app.catalog.accounts
              .filter((a) => a.active)
              .map((a) => ({ value: a.id, label: a.name }))}
          />
          {hasFilter ? (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setFirmId('');
                setPointId('');
                setAccountId('');
              }}
            >
              Tozalash
            </button>
          ) : null}
        </span>
      </div>

      {loading ? <Spinner label="Hisoblanmoqda…" /> : null}
      {!loading && error ? <EmptyState title="Hisobotni yig‘ib bo‘lmadi" hint={error} /> : null}

      {!loading && stats && result ? (
        <>
          {/* Davrlar solishtiruvi — har ko'rsatkich alohida kartada. */}
          <section className="rep-kpis" aria-label="Davrlar solishtiruvi">
            {compareRows.map((row, index) => {
              const now = valueOf(stats.current, row.key);
              const isMargin = row.key === 'margin';
              const fmt = (v: number | null): string =>
                v === null ? '—' : isMargin ? percentText(v) : short(v);
              const full = (v: number | null): string =>
                v === null ? '—' : isMargin ? percentText(v) : money(v);
              const tone = ['teal', 'rose', 'blue', 'amber'][index];
              const icon = (['arrowUp', 'arrowDown', 'trending', 'percent'] as const)[index]!;
              return (
                <div
                  key={row.key}
                  className={`rep-kpi rep-kpi--${tone}${now !== null && now < 0 ? ' rep-kpi--neg' : ''}`}
                >
                  <span className="rep-kpi__top">
                    <span className="rep-kpi__label">{row.label}</span>
                    <span className="rep-kpi__icon">
                      <Icon name={icon} size={18} />
                    </span>
                  </span>
                  <strong className="rep-kpi__value" title={full(now)}>
                    {fmt(now)}
                  </strong>
                  <span className="rep-kpi__rows">
                    {columns
                      .filter((column) => column.key !== 'now')
                      .map((column) => {
                        const value = column.totals ? valueOf(column.totals, row.key) : null;
                        return (
                          <span
                            key={column.key}
                            className="rep-kpi__row"
                            title={column.span ? rangeLabel(column.span) : undefined}
                          >
                            <em>{column.key === 'prev' ? 'Oldingi davr' : 'O‘tgan yil'}</em>
                            <b>{fmt(value)}</b>
                            {now === null || value === null ? null : isMargin ? (
                              <span
                                className={`compare-table__pp${now - value >= 0 ? ' is-good' : ' is-bad'}`}
                              >
                                {now - value >= 0 ? '+' : ''}
                                {(now - value).toFixed(1).replace('.', ',')} p.p.
                              </span>
                            ) : (
                              <DeltaPill
                                percent={growth(now, value)}
                                {...(row.inverse ? { inverse: true } : {})}
                              />
                            )}
                          </span>
                        );
                      })}
                  </span>
                </div>
              );
            })}
          </section>
          {report && firmColumn ? (
            <>
              <section className="firm-hero">
                <button type="button" className="firm-hero__back" onClick={() => setFirmId('')}>
                  ← Barcha firmalar
                </button>
                <div className="firm-hero__main">
                  <span className="rank-list__avatar">{firmColumn.name.trim().charAt(0).toUpperCase()}</span>
                  <div>
                    <h2 className="firm-hero__name">{firmColumn.name}</h2>
                    <span className="firm-hero__sub">{rangeText}</span>
                  </div>
                </div>
                <div className="firm-hero__stats">
                  <div>
                    <span>Kirim</span>
                    <strong>{money(firmColumn.incomeMinor)}</strong>
                  </div>
                  <div>
                    <span>Chiqim</span>
                    <strong>{money(firmColumn.expenseMinor)}</strong>
                    {firmColumn.sharedExpenseMinor !== 0 ? (
                      <small>umumiydan {short(firmColumn.sharedExpenseMinor)}</small>
                    ) : null}
                  </div>
                  <div>
                    <span>Foyda</span>
                    <strong className={firmColumn.profitMinor < 0 ? 'pnl-table__loss' : undefined}>
                      {money(firmColumn.profitMinor)}
                    </strong>
                  </div>
                  <div>
                    <span>Marja</span>
                    <strong>{percentText(firmColumn.marginPercent)}</strong>
                  </div>
                </div>
              </section>

              {firmTrendRow && trend && trend.periods.length > 1 ? (
                <section className="card-x">
                  <div className="card-x__head">
                    <h2 className="card-x__title">{trend.grouping === 'year' ? 'Yillik' : 'Oylik'} trend</h2>
                    <span className="report-legend">
                      <span className="legend-pill">
                        <span className="legend-dot tone-income" />
                        Kirim
                      </span>
                      <span className="legend-pill">
                        <span className="legend-dot tone-expense" />
                        Chiqim
                      </span>
                    </span>
                  </div>
                  <div className="month-bars">
                    {trend.periods.map((period, index) => {
                      const income = firmTrendRow.incomeMinor[index] ?? 0;
                      const expense = firmTrendRow.expenseMinor[index] ?? 0;
                      const peak = Math.max(...firmTrendRow.incomeMinor, ...firmTrendRow.expenseMinor, 1);
                      return (
                        <div
                          className="month-bars__col"
                          key={period}
                          title={`${periodLabel(period, trend.periods)} — kirim ${money(income)}, chiqim ${money(expense)}`}
                        >
                          <div className="month-bars__pair">
                            <span
                              className="month-bars__bar tone-income"
                              style={{ height: `${(income / peak) * 100}%` }}
                            />
                            <span
                              className="month-bars__bar tone-expense"
                              style={{ height: `${(expense / peak) * 100}%` }}
                            />
                          </div>
                          <span className="month-bars__label">{periodLabel(period, trend.periods)}</span>
                          <span className="month-bars__value">{short(income - expense)}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              <div className="dash-row dash-row--three">
                <ShareList
                  title="Kirim manbalari"
                  subtitle="Savdo nuqtalari"
                  items={stats.byPoint}
                  currency={currency}
                  icon="store"
                />
                <ShareList title="To‘lov turlari" items={stats.byAccount} currency={currency} icon="card" />
                <ShareList
                  title="Chiqim tarkibi"
                  subtitle="Kategoriyalar"
                  items={stats.byCategory}
                  currency={currency}
                  icon="tag"
                />
              </div>
            </>
          ) : null}

          {report && !firmColumn ? (
            <FirmTable
              report={report}
              money={money}
              short={short}
              onPick={(id) => setFirmId(id)}
              accountName={(id) => app.accountById(id)?.name ?? '—'}
              currency={currency}
            />
          ) : null}

          {/* Oylar kesimi — firmalar, nuqtalar yoki kategoriyalar, bitta kartada. */}
          <div className="slice-switch" role="tablist" aria-label="Oylar kesimi">
            <span className="slice-switch__label">Oylar kesimida</span>
            {SLICES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={slice === item.id}
                className={`slice-switch__item${slice === item.id ? ' slice-switch__item--on' : ''}`}
                onClick={() => setSlice(item.id)}
              >
                <Icon name={item.icon} size={16} />
                {item.name}
              </button>
            ))}
          </div>

          {slice === 'firms' && trend ? (
            <section className="card-x card-x--flush">
              <div className="card-x__head">
                <h2 className="card-x__title">
                  Firmalar · {trend.grouping === 'year' ? 'yillar' : 'oylar'} kesimida
                </h2>
                <div className="segmented report-legend" role="tablist" aria-label="Ko‘rsatkich">
                  {TREND_METRICS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={metric === item.id}
                      className={`segmented__item${metric === item.id ? ' segmented__item--active' : ''}`}
                      onClick={() => setMetric(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              {trend.periods.length === 0 ? (
                <EmptyState title="Bu davrda ma’lumot yo‘q" />
              ) : (
                <div className="table-wrap">
                  <table className="table matrix-table">
                    <thead>
                      <tr>
                        <th>Firma</th>
                        {trend.periods.map((period) => (
                          <th key={period} className="align-right">
                            {periodLabel(period, trend.periods)}
                          </th>
                        ))}
                        <th className="align-right">Jami</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trend.rows
                        .filter((row) => row[metric].some((value) => value !== 0))
                        .map((row) => {
                          const values = row[metric];
                          const peak = values.reduce((max, value) => Math.max(max, Math.abs(value)), 0) || 1;
                          return (
                            <tr key={row.id}>
                              <td>
                                <button
                                  type="button"
                                  className="matrix-table__name"
                                  onClick={() => {
                                    setFirmId(row.id);
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                  }}
                                >
                                  {row.name}
                                  <Icon name="arrowUp" size={13} />
                                </button>
                              </td>
                              {values.map((value, index) => (
                                <td
                                  key={trend.periods[index] ?? index}
                                  className="align-right"
                                  style={
                                    value === 0
                                      ? undefined
                                      : {
                                          background: `color-mix(in srgb, ${
                                            metric === 'expenseMinor' || value < 0
                                              ? 'var(--viz-expense)'
                                              : 'var(--viz-income)'
                                          } ${((Math.abs(value) / peak) * 22).toFixed(1)}%, transparent)`,
                                        }
                                  }
                                >
                                  {value === 0 ? <span className="matrix-table__zero">—</span> : short(value)}
                                </td>
                              ))}
                              <td className="align-right">
                                <strong>{money(values.reduce((sum, value) => sum + value, 0))}</strong>
                              </td>
                            </tr>
                          );
                        })}
                      <tr className="table-total">
                        <td>Jami</td>
                        {trend.total[metric].map((value, index) => (
                          <td key={trend.periods[index] ?? index} className="align-right">
                            {short(value)}
                          </td>
                        ))}
                        <td className="align-right">
                          {money(trend.total[metric].reduce((sum, value) => sum + value, 0))}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}

          {slice === 'points' ? (
            <section className="card-x card-x--flush">
              <div className="card-x__head">
                <h2 className="card-x__title">Savdo nuqtalari · oylar kesimida</h2>
                <span className="report-legend">Raqamni bosing — o‘sha yozuvlar ochiladi</span>
              </div>
              {renderMatrix(result.pointTrend, 'points')}
            </section>
          ) : null}

          {slice === 'categories' ? (
            <section className="card-x card-x--flush">
              <div className="card-x__head">
                <h2 className="card-x__title">Chiqim kategoriyalari · oylar kesimida</h2>
                <span className="report-legend">Raqamni bosing — o‘sha yozuvlar ochiladi</span>
              </div>
              {renderMatrix(result.categoryTrend, 'categories')}
            </section>
          ) : null}

          <section className="panel">
            <div className="panel__head">
              <h3 className="panel__title">Oldingi davr bilan · kunlik sof foyda</h3>
            </div>
            <div className="panel__body">
              <CompareChart
                current={stats.trend.map((point) => ({
                  key: point.key,
                  valueMinor: point.incomeMinor - point.expenseMinor,
                }))}
                previous={(result.previousTrend ?? []).map((point) => ({
                  key: point.key,
                  valueMinor: point.incomeMinor - point.expenseMinor,
                }))}
                currency={currency}
              />
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

/** Firmalar jadvali — qatorni bosganda firma kartochkasi ochiladi. */
function FirmTable({
  report,
  money,
  short,
  onPick,
  accountName,
  currency,
}: {
  report: ReportResult['firmReport'];
  money: (minor: number) => string;
  short: (minor: number) => string;
  onPick: (id: string) => void;
  accountName: (id: string) => string;
  currency: string;
}) {
  const active = report.columns.filter((column) => column.incomeMinor !== 0 || column.expenseMinor !== 0);
  const idle = report.columns.length - active.length;
  const peak = active.reduce((max, column) => Math.max(max, column.incomeMinor, column.expenseMinor), 0) || 1;
  const incomeMix: NamedTotal[] = report.accountIds.map((id) => ({
    id,
    name: accountName(id),
    totalMinor: report.total.incomeByAccount[id] ?? 0,
  }));

  return (
    <div className="dash-row dash-row--main">
      <section className="card-x card-x--flush">
        <div className="card-x__head">
          <h2 className="card-x__title">Firmalar</h2>
          <span className="count-pill">{active.length}</span>
          <span className="report-legend">Firmani bosing — kartochkasi ochiladi</span>
        </div>
        <div className="table-wrap">
          <table className="table pnl-table">
            <thead>
              <tr>
                <th>Firma</th>
                <th className="pnl-table__bars-head" />
                <th className="align-right">Kirim</th>
                <th className="align-right">Chiqim</th>
                <th className="align-right">Foyda</th>
                <th className="align-right">Marja</th>
              </tr>
            </thead>
            <tbody>
              {active.map((column) => (
                <tr key={column.id} className="pnl-table__row" onClick={() => onPick(column.id)}>
                  <td>
                    <span className="pnl-table__firm">
                      <span className="rank-list__avatar rank-list__avatar--sm">
                        {column.name.trim().charAt(0).toUpperCase()}
                      </span>
                      {column.name}
                    </span>
                  </td>
                  <td className="pnl-table__bars">
                    {column.incomeMinor > 0 ? (
                      <span
                        className="pnl-bar pnl-bar--income"
                        style={{ width: `${(column.incomeMinor / peak) * 100}%` }}
                      />
                    ) : null}
                    {column.expenseMinor > 0 ? (
                      <span
                        className="pnl-bar pnl-bar--expense"
                        style={{ width: `${(column.expenseMinor / peak) * 100}%` }}
                      />
                    ) : null}
                  </td>
                  <td className="align-right">{money(column.incomeMinor)}</td>
                  <td className="align-right">
                    <span className="pnl-table__expense">
                      {money(column.expenseMinor)}
                      {column.sharedExpenseMinor !== 0 ? (
                        <small>umumiydan {short(column.sharedExpenseMinor)}</small>
                      ) : null}
                    </span>
                  </td>
                  <td className="align-right">
                    <strong className={column.profitMinor < 0 ? 'pnl-table__loss' : undefined}>
                      {money(column.profitMinor)}
                    </strong>
                  </td>
                  <td className="align-right">
                    <span
                      className={`margin-pill${(column.marginPercent ?? 0) < 0 ? ' margin-pill--bad' : ''}`}
                    >
                      {percentText(column.marginPercent)}
                    </span>
                  </td>
                </tr>
              ))}
              {idle > 0 ? (
                <tr className="pnl-table__idle">
                  <td colSpan={6}>Yana {idle} ta firmada bu davrda harakat yo‘q</td>
                </tr>
              ) : null}
              <tr className="table-total">
                <td>Jami</td>
                <td />
                <td className="align-right">{money(report.total.incomeMinor)}</td>
                <td className="align-right">{money(report.total.expenseMinor)}</td>
                <td className="align-right">{money(report.total.profitMinor)}</td>
                <td className="align-right">{percentText(report.total.marginPercent)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <div className="dash-col">
        <ShareList
          title="Kirim tarkibi"
          subtitle="To‘lov turlari bo‘yicha"
          items={incomeMix}
          currency={currency}
          icon="card"
        />
        <section className="card-x">
          <div className="card-x__head">
            <h2 className="card-x__title">Chiqim tarkibi</h2>
          </div>
          <ul className="share-list">
            {[
              {
                id: 'direct',
                name: 'Firmaga bog‘langan',
                value: report.total.directExpenseMinor,
                tone: 'amber',
              },
              {
                id: 'shared',
                name: 'Umumiy (taqsimlangan)',
                value: report.total.sharedExpenseMinor,
                tone: 'blue',
              },
            ].map((row) => {
              const percent =
                report.total.expenseMinor > 0 ? (row.value / report.total.expenseMinor) * 100 : 0;
              return (
                <li key={row.id} className={`share-list__item tone-${row.tone}`}>
                  <div className="share-list__row">
                    <span className="share-list__name">{row.name}</span>
                    <span className="share-list__amount">{short(row.value)}</span>
                    <strong className="share-list__pct">{percent.toFixed(0)}%</strong>
                  </div>
                  <span className="share-list__track">
                    <span style={{ width: `${Math.max(percent, 1)}%` }} />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
