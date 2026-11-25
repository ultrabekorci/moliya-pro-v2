'use client';

/**
 * Hisobot konstruktori: chapda parametrlar, o'ngda natija.
 *
 * Parametr o'zgarganda natija o'zi qayta hisoblanadi — «hisoblash» tugmasini
 * bosish shart emas. Hammasi bitta chaqiruvdan keladi (`tx.report`), shunda
 * jadval va grafik doim bir xil ma'lumotdan chizadi.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { CompareChart, compact } from '@/components/charts';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { DeltaPill, KpiCard, ShareList } from '../dashboard/widgets';
import { Button, EmptyState, Select, Spinner } from '@/components/ui';
import { formatHuman, formatShort, previousPeriod, resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import type { ReportResult } from '@/shared/api';
import type { DateRange, NamedTotal } from '@/shared/types';

type ReportKind = 'pnl' | 'trend' | 'points' | 'categories';

/** Dinamika jadvalida qaysi ko'rsatkich ko'rsatiladi. */
type TrendMetric = 'incomeMinor' | 'expenseMinor' | 'profitMinor';

const TREND_METRICS: { id: TrendMetric; label: string }[] = [
  { id: 'incomeMinor', label: 'Kirim' },
  { id: 'expenseMinor', label: 'Chiqim' },
  { id: 'profitMinor', label: 'Foyda' },
];

const REPORT_TYPES: { id: ReportKind; name: string; icon: IconName }[] = [
  { id: 'pnl', name: 'Foyda va zarar', icon: 'trending' },
  { id: 'trend', name: 'Dinamika', icon: 'chart' },
  { id: 'points', name: 'Savdo nuqtalari', icon: 'store' },
  { id: 'categories', name: 'Chiqim kategoriyalari', icon: 'tag' },
];

const PERIOD_TABS: { preset: PeriodPreset; label: string }[] = [
  { preset: 'this_month', label: 'Oy' },
  { preset: 'this_quarter', label: 'Chorak' },
  { preset: 'this_year', label: 'Yil' },
  { preset: 'custom', label: 'Boshqa' },
];

/** Yuklab olinadigan CSV. Nuqtali vergul — Excel uni o'zi ustunlarga bo'ladi. */
function downloadCsv(name: string, rows: readonly (readonly string[])[]): void {
  const escape = (cell: string): string => (/[";\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const text = rows.map((row) => row.map(escape).join(';')).join('\r\n');
  // BOM — Excel faylni UTF-8 deb tanishi uchun.
  const blob = new Blob([`\ufeff${text}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function percentText(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1).replace('.', ',')}%`;
}

export default function ReportsPage() {
  const app = useApp();
  const { toast } = useToast();

  const [kind, setKind] = useState<ReportKind>('pnl');
  const [metric, setMetric] = useState<TrendMetric>('incomeMinor');
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [customStart, setCustomStart] = useState(app.today);
  const [customEnd, setCustomEnd] = useState(app.today);
  const [firmId, setFirmId] = useState('');
  const [pointId, setPointId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [range, setRange] = useState<DateRange | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const [summarizing, setSummarizing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const resolved = resolvePeriod(preset, app.today, { start: customStart, end: customEnd });
    setRange(resolved);
    try {
      const data = await call('tx.report', {
        range: resolved,
        previousRange: previousPeriod(preset, resolved, app.today),
        firmId: firmId || null,
        pointId: pointId || null,
        accountId: accountId || null,
      });
      setResult(data);
      // Parametr o'zgardi — eski xulosa endi boshqa davrga tegishli.
      setSummary('');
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
  // Ro'yxat qat'iy, shuning uchun birinchi element har doim bor.
  const type = REPORT_TYPES.find((item) => item.id === kind) ?? REPORT_TYPES[0]!;

  const rangeText = range ? `${formatHuman(range.start)} — ${formatHuman(range.end)}` : '';
  const money = (minor: number): string => formatMinor(minor, currency, { maxDecimals: 0 });

  // Bir yil ichidagi davrda yilni takrorlashning hojati yo'q.
  const oneYear = new Set((trend?.periods ?? []).map((period) => period.slice(0, 4))).size <= 1;
  const periodLabel = (period: string): string =>
    trend?.grouping === 'year' || oneYear ? formatShort(period) : `${formatShort(period)} ${period.slice(2, 4)}`;

  /**
   * Katak foni — qator ichidagi ulush. Bitta rang (sequential), foyda uchun
   * esa ikki qutbli: manfiy foyda boshqa rangda bo'lishi kerak. Son doim
   * yozilgani uchun rang yagona signal emas.
   */
  const tintOf = (value: number, peak: number): string | undefined => {
    if (peak <= 0 || value === 0) return undefined;
    const share = Math.min(Math.abs(value) / peak, 1);
    const hue =
      metric === 'profitMinor'
        ? value < 0
          ? 'var(--viz-expense)'
          : 'var(--viz-income)'
        : 'var(--viz-bar)';
    return `color-mix(in srgb, ${hue} ${(share * 20).toFixed(1)}%, transparent)`;
  };

  /** Kesim hisobotlari (nuqta/kategoriya) uchun umumiy satrlar. */
  const sliceRows: NamedTotal[] =
    kind === 'points' ? (stats?.byPoint ?? []) : kind === 'categories' ? (stats?.byCategory ?? []) : [];
  const sliceTotal = sliceRows.reduce((sum, row) => sum + row.totalMinor, 0);

  const exportCsv = (): void => {
    if (!stats) return;
    const head = [type.name, rangeText, `Valyuta: ${currency}`];
    if (kind === 'pnl' && report) {
      const names = report.columns.map((column) => column.name);
      downloadCsv('foyda-zarar.csv', [
        head,
        [],
        ['Ko‘rsatkich', ...names, 'Jami'],
        ['Kirim', ...report.columns.map((c) => String(c.incomeMinor)), String(report.total.incomeMinor)],
        [
          'Bevosita chiqim',
          ...report.columns.map((c) => String(c.directExpenseMinor)),
          String(report.total.directExpenseMinor),
        ],
        [
          'Umumiy chiqim (taqsimlangan)',
          ...report.columns.map((c) => String(c.sharedExpenseMinor)),
          String(report.total.sharedExpenseMinor),
        ],
        ['Jami chiqim', ...report.columns.map((c) => String(c.expenseMinor)), String(report.total.expenseMinor)],
        ['Foyda', ...report.columns.map((c) => String(c.profitMinor)), String(report.total.profitMinor)],
        [
          'Marja',
          ...report.columns.map((c) => percentText(c.marginPercent)),
          percentText(report.total.marginPercent),
        ],
      ]);
      return;
    }
    if (kind === 'trend' && trend) {
      const metricName = TREND_METRICS.find((item) => item.id === metric)?.label ?? '';
      downloadCsv('dinamika.csv', [
        [...head, metricName],
        [],
        ['Firma', ...trend.periods, 'Jami'],
        ...trend.rows.map((row) => [
          row.name,
          ...row[metric].map(String),
          String(row[metric].reduce((sum, value) => sum + value, 0)),
        ]),
        [
          'Jami',
          ...trend.total[metric].map(String),
          String(trend.total[metric].reduce((sum, value) => sum + value, 0)),
        ],
      ]);
      return;
    }
    downloadCsv(kind === 'points' ? 'nuqtalar.csv' : 'kategoriyalar.csv', [
      head,
      [],
      ['Nom', 'Summa', 'Ulush'],
      ...sliceRows.map((row) => [
        row.name,
        String(row.totalMinor),
        sliceTotal > 0 ? percentText((row.totalMinor / sliceTotal) * 100) : '—',
      ]),
      ['Jami', String(sliceTotal), '100,0%'],
    ]);
  };

  const growth = (now: number, then: number): number | null =>
    then === 0 ? null : ((now - then) / Math.abs(then)) * 100;
  const marginOf = (profit: number, income: number): number | null => (income > 0 ? (profit / income) * 100 : null);
  const hasFilter = firmId !== '' || pointId !== '' || accountId !== '';
  const previousSlice = new Map(
    (kind === 'points' ? (stats?.previousByPoint ?? []) : (stats?.previousByCategory ?? [])).map((row) => [
      row.id,
      row.totalMinor,
    ]),
  );
  const sliceMax = sliceRows.reduce((max, row) => Math.max(max, row.totalMinor), 0) || 1;
  const firmMax =
    report?.columns.reduce((max, column) => Math.max(max, column.incomeMinor, column.expenseMinor), 0) || 1;
  // Harakatsiz firmalar jadvalni nollar bilan to'ldirmasin — ular soni alohida aytiladi.
  const activeColumns = report?.columns.filter((column) => column.incomeMinor !== 0 || column.expenseMinor !== 0) ?? [];
  const idleCount = (report?.columns.length ?? 0) - activeColumns.length;
  const short = (minor: number): string => compact(minor, currency);
  const incomeMix: NamedTotal[] = report
    ? report.accountIds.map((id) => ({
        id,
        name: app.accountById(id)?.name ?? '—',
        totalMinor: report.total.incomeByAccount[id] ?? 0,
      }))
    : [];

  return (
    <div className="reports">
      <div className="page-head">
        <h1 className="page-head__title">Hisobotlar</h1>
        <div className="page-head__right">
          <Button size="small" onClick={exportCsv} disabled={!stats}>
            <Icon name="arrowDown" size={15} />
            CSV
          </Button>
          {app.aiEnabled ? (
            <Button
              size="small"
              busy={summarizing}
              disabled={!stats}
                onClick={() => {
                  void (async () => {
                    setSummarizing(true);
                    try {
                      const found = await call('ai.summary', {
                        range: resolvePeriod(preset, app.today, { start: customStart, end: customEnd }),
                        previousRange: previousPeriod(
                          preset,
                          resolvePeriod(preset, app.today, { start: customStart, end: customEnd }),
                          app.today,
                        ),
                        firmId: firmId || null,
                        pointId: pointId || null,
                        accountId: accountId || null,
                      });
                      setSummary(found.text);
                    } catch (caught) {
                      toast(errorMessage(caught), 'error');
                    } finally {
                      setSummarizing(false);
                    }
                  })();
                }}
            >
              <Icon name="sparkles" size={15} />
              AI xulosa
            </Button>
          ) : null}
          <Button size="small" variant="primary" onClick={() => window.print()} disabled={!stats}>
            Chop etish
          </Button>
        </div>
      </div>

      <div className="report-tabs" role="tablist" aria-label="Hisobot turi">
        {REPORT_TYPES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={kind === item.id}
            className={`report-tab${kind === item.id ? ' report-tab--active' : ''}`}
            onClick={() => setKind(item.id)}
          >
            <span className="report-tab__icon">
              <Icon name={item.icon} size={18} />
            </span>
            {item.name}
          </button>
        ))}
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
        ) : (
          <span className="report-filters__range">
            <Icon name="calendar" size={16} />
            {rangeText}
          </span>
        )}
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
            placeholder="Barcha hisoblar"
            options={app.catalog.accounts.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }))}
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

      {!loading && stats ? (
        <>
          {summary ? (
            <section className="card-x ai-summary">
              <div className="card-x__head">
                <span className="chip-icon chip-icon--sm tone-teal">
                  <Icon name="sparkles" size={16} />
                </span>
                <h2 className="card-x__title">AI xulosa</h2>
              </div>
              <p className="ai-summary__text">{summary}</p>
            </section>
          ) : null}

          <div className="kpi-grid">
            <KpiCard
              label="Kirim"
              icon="arrowDown"
              tone="teal"
              value={money(stats.current.incomeMinor)}
              deltaPercent={growth(stats.current.incomeMinor, stats.previous.incomeMinor)}
              spark={stats.trend.map((point) => point.incomeMinor)}
              note={`oldingi: ${short(stats.previous.incomeMinor)}`}
            />
            <KpiCard
              label="Chiqim"
              icon="arrowUp"
              tone="amber"
              value={money(stats.current.expenseMinor)}
              deltaPercent={growth(stats.current.expenseMinor, stats.previous.expenseMinor)}
              inverse
              spark={stats.trend.map((point) => point.expenseMinor)}
              note={`oldingi: ${short(stats.previous.expenseMinor)}`}
            />
            <KpiCard
              label="Sof foyda"
              icon="trending"
              tone="blue"
              value={money(stats.current.profitMinor)}
              deltaPercent={growth(stats.current.profitMinor, stats.previous.profitMinor)}
              spark={stats.trend.map((point) => point.incomeMinor - point.expenseMinor)}
              note={`oldingi: ${short(stats.previous.profitMinor)}`}
            />
            <KpiCard
              label="Marja"
              icon="percent"
              tone="rose"
              value={percentText(marginOf(stats.current.profitMinor, stats.current.incomeMinor))}
              note={`oldingi: ${percentText(marginOf(stats.previous.profitMinor, stats.previous.incomeMinor))}`}
            />
          </div>

          {kind === 'pnl' && report ? (
            <div className="dash-row dash-row--main">
              <section className="card-x card-x--flush">
                <div className="card-x__head">
                  <h2 className="card-x__title">Firmalar bo‘yicha</h2>
                  <span className="count-pill">{activeColumns.length}</span>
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
                      {activeColumns.map((column) => (
                        <tr key={column.id}>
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
                              <span className="pnl-bar pnl-bar--income" style={{ width: `${(column.incomeMinor / firmMax) * 100}%` }} />
                            ) : null}
                            {column.expenseMinor > 0 ? (
                              <span className="pnl-bar pnl-bar--expense" style={{ width: `${(column.expenseMinor / firmMax) * 100}%` }} />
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
                            <span className={`margin-pill${(column.marginPercent ?? 0) < 0 ? ' margin-pill--bad' : ''}`}>
                              {percentText(column.marginPercent)}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {idleCount > 0 ? (
                        <tr className="pnl-table__idle">
                          <td colSpan={6}>Yana {idleCount} ta firmada bu davrda harakat yo‘q</td>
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
                <ShareList title="Kirim tarkibi" subtitle="To‘lov turlari bo‘yicha" items={incomeMix} currency={currency} icon="card" />
                <section className="card-x">
                  <div className="card-x__head">
                    <h2 className="card-x__title">Chiqim tarkibi</h2>
                  </div>
                  <ul className="share-list">
                    {[
                      { id: 'direct', name: 'Firmaga bog‘langan', value: report.total.directExpenseMinor, tone: 'amber' },
                      { id: 'shared', name: 'Umumiy (taqsimlangan)', value: report.total.sharedExpenseMinor, tone: 'blue' },
                    ].map((row) => {
                      const percent = report.total.expenseMinor > 0 ? (row.value / report.total.expenseMinor) * 100 : 0;
                      return (
                        <li key={row.id} className={`share-list__item tone-${row.tone}`}>
                          <div className="share-list__row">
                            <span className="share-list__name">{row.name}</span>
                            <span className="share-list__amount">{money(row.value)}</span>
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
          ) : null}

            {kind === 'trend' && trend ? (
              <section className="panel card-x--flush">
                <div className="panel__head">
                  <h2 className="panel__title">
                    {trend.grouping === 'year' ? 'Yillar' : 'Oylar'} bo‘yicha
                  </h2>
                  <div className="segmented" role="tablist" aria-label="Ko‘rsatkich">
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
                  <p className="panel__empty">Bu davrda ma’lumot yo‘q</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table trend-table">
                      <thead>
                        <tr>
                          <th>Firma</th>
                          {trend.periods.map((period) => (
                            <th key={period} className="align-right">
                              {periodLabel(period)}
                            </th>
                          ))}
                          <th className="align-right">Jami</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trend.rows.map((row) => {
                          const values = row[metric];
                          const peak = values.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
                          return (
                            <tr key={row.id}>
                              <td>{row.name}</td>
                              {values.map((value, index) => (
                                <td
                                  key={trend.periods[index] ?? index}
                                  className="align-right"
                                  style={{ background: tintOf(value, peak) }}
                                >
                                  {money(value)}
                                </td>
                              ))}
                              <td className="align-right">
                                {money(values.reduce((sum, value) => sum + value, 0))}
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="table-total">
                          <td>Jami</td>
                          {trend.total[metric].map((value, index) => (
                            <td key={trend.periods[index] ?? index} className="align-right">
                              {money(value)}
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

          {kind === 'points' || kind === 'categories' ? (
            <section className="card-x card-x--flush">
              <div className="card-x__head">
                <h2 className="card-x__title">{kind === 'points' ? 'Savdo nuqtalari reytingi' : 'Chiqim kategoriyalari'}</h2>
                <span className="count-pill">{sliceRows.length}</span>
                <span className="report-legend">jami {money(sliceTotal)}</span>
              </div>
              {sliceRows.length === 0 ? (
                <EmptyState title="Bu davrda ma’lumot yo‘q" />
              ) : (
                <ul className="slice-list">
                  {sliceRows.map((row, index) => {
                    const share = sliceTotal > 0 ? (row.totalMinor / sliceTotal) * 100 : 0;
                    return (
                      <li key={row.id} className="slice-list__item">
                        <span className="slice-list__rank">{index + 1}</span>
                        <span className="slice-list__main">
                          <span className="slice-list__top">
                            <strong className="slice-list__name">{row.name}</strong>
                            <span className="slice-list__amount">{money(row.totalMinor)}</span>
                          </span>
                          <span className="slice-list__track">
                            <span
                              className={kind === 'points' ? 'tone-income' : 'tone-expense'}
                              style={{ width: `${Math.max((row.totalMinor / sliceMax) * 100, 1)}%` }}
                            />
                          </span>
                        </span>
                        <span className="slice-list__side">
                          <strong>{percentText(share)}</strong>
                          <DeltaPill
                            percent={growth(row.totalMinor, previousSlice.get(row.id) ?? 0)}
                            {...(kind === 'categories' ? { inverse: true } : {})}
                          />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : null}

            <section className="panel">
              <div className="panel__head">
                <h3 className="panel__title">Oldingi davr bilan solishtirish · sof foyda</h3>
              </div>
              <div className="panel__body">
                <CompareChart
                  current={stats.trend.map((point) => ({
                    key: point.key,
                    valueMinor: point.incomeMinor - point.expenseMinor,
                  }))}
                  previous={(result?.previousTrend ?? []).map((point) => ({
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
