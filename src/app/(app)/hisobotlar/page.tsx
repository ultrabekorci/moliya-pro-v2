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
import { CompareChart } from '@/components/charts';
import { Button, EmptyState, Select, Spinner } from '@/components/ui';
import { formatHuman, formatShort, previousPeriod, resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import { growthPercent } from '@/shared/stats';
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

const REPORT_TYPES: { id: ReportKind; name: string; about: string }[] = [
  { id: 'pnl', name: 'Foyda va zarar', about: 'Firmalar kesimida kirim, chiqim va marja' },
  { id: 'trend', name: 'Dinamika', about: 'Oylar bo‘yicha firma kesimi — nima o‘zgarganini ko‘rsatadi' },
  { id: 'points', name: 'Kirim — nuqtalar bo‘yicha', about: 'Har bir savdo nuqtasining kirimi va ulushi' },
  { id: 'categories', name: 'Chiqim — kategoriyalar bo‘yicha', about: 'Kategoriyalar kesimidagi chiqim' },
];

const PERIOD_TABS: { preset: PeriodPreset; label: string }[] = [
  { preset: 'this_month', label: 'Oy' },
  { preset: 'this_quarter', label: 'Chorak' },
  { preset: 'this_year', label: 'Yil' },
  { preset: 'custom', label: 'Boshqa' },
];

const ALLOCATION_TEXT: Record<string, string> = {
  direct: 'taqsimlanmaydi',
  proRataIncome: 'daromadga proporsional taqsimlanadi',
  equal: 'firmalar orasida teng taqsimlanadi',
};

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
    return <EmptyState title="Ruxsat yo‘q" hint="Hisobotlarni ko‘rish huquqi berilmagan." />;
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

  const sharedNote =
    report === null || report.sharedTotalMinor === 0
      ? 'Bu davrda firmaga bog‘lanmagan xarajat bo‘lmagan.'
      : `Umumiy chiqim ${money(report.sharedTotalMinor)} — ${report.sharedShares
          .map((share) => `${share.name} ${percentText(share.percent)}`)
          .join(', ')}. Ulushlar yig‘indisi aynan umumiy summaga teng.`;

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

  return (
    <div className="builder">
      <aside className="builder__params">
        <div>
          <h1 className="builder__title">Hisobot yig‘ish</h1>
          <span className="builder__hint">Parametrni o‘zgartirsangiz natija darhol qayta hisoblanadi</span>
        </div>

        <div className="builder__group">
          <span className="builder__legend">Hisobot turi</span>
          {REPORT_TYPES.map((item) => (
            <label key={item.id} className={`builder__type${kind === item.id ? ' builder__type--active' : ''}`}>
              <input
                type="radio"
                name="report-kind"
                className="builder__radio"
                checked={kind === item.id}
                onChange={() => setKind(item.id)}
              />
              <span className="builder__type-text">
                <strong>{item.name}</strong>
                <span className="builder__type-about">{item.about}</span>
              </span>
            </label>
          ))}
        </div>

        <div className="builder__group">
          <span className="builder__legend">Davr</span>
          <div className="segmented segmented--fill" role="tablist" aria-label="Davr">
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
            <div className="builder__dates">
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
            </div>
          ) : (
            <span className="builder__hint">{rangeText}</span>
          )}
        </div>

        <div className="builder__group">
          <span className="builder__legend">Filtr</span>
          <Select
            value={firmId}
            onChange={setFirmId}
            placeholder="Barcha firmalar"
            options={app.catalog.firms.filter((f) => f.active).map((f) => ({ value: f.id, label: f.name }))}
          />
          <Select
            value={pointId}
            onChange={setPointId}
            placeholder="Barcha nuqtalar"
            options={app.catalog.points.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name }))}
          />
          <Select
            value={accountId}
            onChange={setAccountId}
            placeholder="Barcha hisoblar"
            options={app.catalog.accounts.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }))}
          />
        </div>

        <p className="builder__note">
          Umumiy (firmaga bog‘lanmagan) xarajat{' '}
          <strong>{ALLOCATION_TEXT[app.config.sharedExpenseAllocation] ?? '—'}</strong> — Sozlamalardan.
          Daromadga kirmaydigan nuqtalar hisobga olinmaydi, o‘tkazmalar esa hisobotga umuman kirmaydi.
        </p>

        <div className="builder__actions">
          <Button variant="primary" block busy={loading} onClick={() => void load()}>
            Qayta hisoblash
          </Button>
        </div>
      </aside>

      <main className="builder__result">
        <div className="builder__head">
          <div>
            <h2 className="builder__result-title">{type.name}</h2>
            <p className="builder__meta">
              {rangeText} · hisobot valyutasi {currency}
              {stats ? ` · ${stats.transactionCount} yozuv` : ''}
            </p>
          </div>
          <div className="builder__head-actions">
            <Button size="small" onClick={exportCsv} disabled={!stats}>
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
                Xulosa yozdirish
              </Button>
            ) : null}
            <Button size="small" variant="primary" onClick={() => window.print()} disabled={!stats}>
              Bosib chiqarish
            </Button>
          </div>
        </div>

        {loading ? <Spinner label="Hisoblanmoqda…" /> : null}
        {!loading && error ? <EmptyState title="Hisobotni yig‘ib bo‘lmadi" hint={error} /> : null}

        {!loading && stats ? (
          <>
            {summary ? (
              <section className="panel ai-summary">
                <div className="panel__head">
                  <h2 className="panel__title">Xulosa</h2>
                  <span className="panel__hint">Gemini yozgan · raqamlar ilovadan</span>
                </div>
                <p className="ai-summary__text">{summary}</p>
              </section>
            ) : null}

            <div className="stat-grid stat-grid--4">
              <div className="stat">
                <span className="stat__label">Kirim</span>
                <strong className="stat__value">{money(stats.current.incomeMinor)}</strong>
                <span className="stat__hint">
                  oldingi davr {money(stats.previous.incomeMinor)} ·{' '}
                  {percentText(growthPercent(stats.current.incomeMinor, stats.previous.incomeMinor))}
                </span>
              </div>
              <div className="stat">
                <span className="stat__label">Chiqim</span>
                <strong className="stat__value">{money(stats.current.expenseMinor)}</strong>
                <span className="stat__hint">
                  oldingi davr {money(stats.previous.expenseMinor)} ·{' '}
                  {percentText(growthPercent(stats.current.expenseMinor, stats.previous.expenseMinor))}
                </span>
              </div>
              <div className="stat">
                <span className="stat__label">Foyda</span>
                <strong className="stat__value">{money(stats.current.profitMinor)}</strong>
                <span className="stat__hint">
                  oldingi davr {money(stats.previous.profitMinor)} ·{' '}
                  {percentText(growthPercent(stats.current.profitMinor, stats.previous.profitMinor))}
                </span>
              </div>
              <div className="stat">
                <span className="stat__label">Marja</span>
                <strong className="stat__value">
                  {percentText(
                    stats.current.incomeMinor > 0
                      ? (stats.current.profitMinor / stats.current.incomeMinor) * 100
                      : null,
                  )}
                </strong>
                <span className="stat__hint">
                  oldingi davr{' '}
                  {percentText(
                    stats.previous.incomeMinor > 0
                      ? (stats.previous.profitMinor / stats.previous.incomeMinor) * 100
                      : null,
                  )}
                </span>
              </div>
            </div>

            {kind === 'pnl' && report ? (
              <section className="panel">
                <div className="table-wrap">
                  <table className="table report-table">
                    <thead>
                      <tr>
                        <th>Ko‘rsatkich</th>
                        {report.columns.map((column) => (
                          <th key={column.id} className="align-right">
                            {column.name}
                          </th>
                        ))}
                        <th className="align-right">Jami</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="report-table__head-row">
                        <td>Kirim</td>
                        {report.columns.map((c) => (
                          <td key={c.id} className="align-right">{money(c.incomeMinor)}</td>
                        ))}
                        <td className="align-right">{money(report.total.incomeMinor)}</td>
                      </tr>
                      {report.accountIds.map((id) => (
                        <tr key={id} className="report-table__sub">
                          <td>shundan {app.accountById(id)?.name ?? '—'}</td>
                          {report.columns.map((c) => (
                            <td key={c.id} className="align-right">{money(c.incomeByAccount[id] ?? 0)}</td>
                          ))}
                          <td className="align-right">{money(report.total.incomeByAccount[id] ?? 0)}</td>
                        </tr>
                      ))}
                      <tr className="report-table__head-row">
                        <td>Bevosita chiqim</td>
                        {report.columns.map((c) => (
                          <td key={c.id} className="align-right">{money(c.directExpenseMinor)}</td>
                        ))}
                        <td className="align-right">{money(report.total.directExpenseMinor)}</td>
                      </tr>
                      <tr className="report-table__head-row">
                        <td>Umumiy chiqim (taqsimlangan)</td>
                        {report.columns.map((c) => (
                          <td key={c.id} className="align-right">{money(c.sharedExpenseMinor)}</td>
                        ))}
                        <td className="align-right">{money(report.total.sharedExpenseMinor)}</td>
                      </tr>
                      <tr className="table-total">
                        <td>Jami chiqim</td>
                        {report.columns.map((c) => (
                          <td key={c.id} className="align-right">{money(c.expenseMinor)}</td>
                        ))}
                        <td className="align-right">{money(report.total.expenseMinor)}</td>
                      </tr>
                      <tr className="table-total">
                        <td>Foyda</td>
                        {report.columns.map((c) => (
                          <td key={c.id} className="align-right">{money(c.profitMinor)}</td>
                        ))}
                        <td className="align-right">{money(report.total.profitMinor)}</td>
                      </tr>
                      <tr className="table-total">
                        <td>Marja</td>
                        {report.columns.map((c) => (
                          <td key={c.id} className="align-right">{percentText(c.marginPercent)}</td>
                        ))}
                        <td className="align-right">{percentText(report.total.marginPercent)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="panel__foot">{sharedNote}</p>
              </section>
            ) : null}

            {kind === 'trend' && trend ? (
              <section className="panel">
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
                <p className="panel__foot">
                  Katakning fon to‘qligi — shu qator ichidagi eng katta qiymatga nisbatan. Har bir
                  ustun alohida hisoblanadi: umumiy xarajat o‘sha {trend.grouping === 'year' ? 'yilning' : 'oyning'}{' '}
                  daromadiga qarab taqsimlanadi.
                </p>
              </section>
            ) : null}

            {kind === 'points' || kind === 'categories' ? (
              <section className="panel">
                {sliceRows.length === 0 ? (
                  <p className="panel__empty">Bu davrda ma’lumot yo‘q</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table report-table">
                      <thead>
                        <tr>
                          <th>{kind === 'points' ? 'Savdo nuqtasi' : 'Kategoriya'}</th>
                          <th className="align-right">Summa</th>
                          <th className="align-right">Ulush</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sliceRows.map((row) => (
                          <tr key={row.id}>
                            <td>{row.name}</td>
                            <td className="align-right amount">{money(row.totalMinor)}</td>
                            <td className="align-right">
                              {percentText(sliceTotal > 0 ? (row.totalMinor / sliceTotal) * 100 : null)}
                            </td>
                          </tr>
                        ))}
                        <tr className="table-total">
                          <td>Jami</td>
                          <td className="align-right">{money(sliceTotal)}</td>
                          <td className="align-right">100,0%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : null}

            <section className="panel">
              <div className="panel__head">
                <h3 className="panel__title">Davrlar taqqoslashi · foyda</h3>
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
      </main>
    </div>
  );
}
