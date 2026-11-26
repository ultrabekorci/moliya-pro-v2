'use client';

/**
 * Dashboard: qoldiq lentasi, KPI plitalari, dinamika grafigi, kesimlar va
 * so'nggi tranzaksiyalar. Ketma-ketlik bitta savolga bo'ysunadi — «pul qancha va
 * qayerda», keyin «davr ichida nima bo'ldi».
 *
 * Firma tanlovi katalogdan keladi — hech qanday firma nomi kodda yozilmagan.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { EmptyState, Select } from '@/components/ui';
import { previousPeriod, resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { growthPercent } from '@/shared/stats';
import { buildInsights } from '@/shared/insights';
import { formatMinor } from '@/shared/money';
import type { DashboardStats, DateRange, Transaction } from '@/shared/types';
import { InsightPanel, RecentFeed } from './panels';
import { accountIconOf, categoryIconOf } from '@/components/entity-icons';
import { BalanceCard, CashflowCard, DashboardSkeleton, shortMoney, FirmOverview, KpiCard, RankList, ShareList } from './widgets';

const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: 'Bugun',
  this_month: 'Shu oy',
  last_month: "O'tgan oy",
  this_quarter: 'Shu chorak',
  this_year: 'Shu yil',
  last_year: "O'tgan yil",
  all: 'Butun davr',
  custom: 'Boshqa davr',
};

/** Kundalik to'rtta davr — almashtirgichda. Qolganlari yonidagi ro'yxatda. */
const TAB_PRESETS: PeriodPreset[] = ['this_month', 'last_month', 'this_quarter', 'this_year'];
const MORE_PRESETS: PeriodPreset[] = ['today', 'last_year', 'all', 'custom'];

/** Foyda marjasi — foydaning kirimdagi ulushi. Kirim bo'lmasa ma'nosi yo'q. */
function margin(profitMinor: number, incomeMinor: number): number | null {
  return incomeMinor > 0 ? (profitMinor / incomeMinor) * 100 : null;
}

function percentText(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1).replace('.', ',')}%`;
}

const FEED_LIMIT = 8;

/** Davr boshidan yig'ilib borgan sof foyda — kunlik sakrashlardan ko'ra yo'nalish aniqroq. */
function cumulativeProfit(points: readonly { incomeMinor: number; expenseMinor: number }[]): number[] {
  let running = 0;
  return points.map((point) => (running += point.incomeMinor - point.expenseMinor));
}

/** Kunlik foyda marjasi (%) — kirim bo'lmagan kun oldingi qiymatni takrorlaydi. */
function marginTrend(points: readonly { incomeMinor: number; expenseMinor: number }[]): number[] {
  let last = 0;
  return points.map((point) => {
    if (point.incomeMinor > 0) last = ((point.incomeMinor - point.expenseMinor) / point.incomeMinor) * 100;
    return last;
  });
}

export default function DashboardPage() {
  const { catalog, today, baseCurrency, balances, allowed, accountById, categoryById } = useApp();
  const { toast } = useToast();

  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [firmId, setFirmId] = useState('');
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [range, setRange] = useState<DateRange | null>(null);
  const [feed, setFeed] = useState<Transaction[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setFeedLoading(true);
    setError('');
    const resolved = resolvePeriod(preset, today, { start: customStart, end: customEnd });
    setRange(resolved);

    // So'nggi tranzaksiyalar davrga bog'liq emas — ular «hozir nima bo'lyapti» ni
    // ko'rsatadi, shuning uchun faqat firma bo'yicha filtrlanadi.
    const feedPromise = call('tx.list', {
      filter: firmId ? { firmId } : {},
      limit: FEED_LIMIT,
      offset: 0,
    })
      .then((page) => setFeed(page.items))
      .catch(() => setFeed([]))
      .finally(() => setFeedLoading(false));

    try {
      const result = await call('tx.dashboard', {
        range: resolved,
        previousRange: previousPeriod(preset, resolved, today),
        firmId: firmId || null,
      });
      setStats(result);
    } catch (caught) {
      setError(errorMessage(caught));
      toast(errorMessage(caught), 'error');
    } finally {
      setLoading(false);
    }
    await feedPromise;
  }, [preset, firmId, customStart, customEnd, today, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!allowed('dashboard', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" />;
  }

  const currency = stats?.baseCurrency || baseCurrency;
  const currentMargin = stats ? margin(stats.current.profitMinor, stats.current.incomeMinor) : null;
  const previousMargin = stats ? margin(stats.previous.profitMinor, stats.previous.incomeMinor) : null;

  // Xulosalar klientda hisoblanadi: ma'lumot allaqachon kelgan, server bilan
  // yana bir marta gaplashishning hojati yo'q.
  const insights =
    stats && range
      ? buildInsights(stats, {
          today,
          range,
          money: (minor) => formatMinor(minor, currency, { maxDecimals: 0 }),
        })
      : [];

  return (
    <>
      <div className="page-head">
        <h1 className="page-head__title">Dashboard</h1>

        <div className="segmented" role="tablist" aria-label="Davr">
          {TAB_PRESETS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={preset === item}
              className={`segmented__item${preset === item ? ' segmented__item--active' : ''}`}
              onClick={() => setPreset(item)}
            >
              {PERIOD_LABELS[item]}
            </button>
          ))}
        </div>

        <div className="page-head__right">
          <Select
            compact
            value={MORE_PRESETS.includes(preset) ? preset : ''}
            onChange={(value) => {
              if (value) setPreset(value as PeriodPreset);
            }}
            placeholder="Boshqa davr"
            options={MORE_PRESETS.map((item) => ({ value: item, label: PERIOD_LABELS[item] }))}
          />
          <Select
            compact
            value={firmId}
            onChange={setFirmId}
            placeholder="Barcha firmalar"
            options={catalog.firms.filter((firm) => firm.active).map((firm) => ({ value: firm.id, label: firm.name }))}
          />
        </div>
      </div>

      {preset === 'custom' ? (
        <div className="filters__custom">
          <input
            className="input input--compact"
            type="date"
            value={customStart}
            onChange={(event) => setCustomStart(event.target.value)}
          />
          <span>—</span>
          <input
            className="input input--compact"
            type="date"
            value={customEnd}
            onChange={(event) => setCustomEnd(event.target.value)}
          />
        </div>
      ) : null}

      {loading ? <DashboardSkeleton /> : null}
      {!loading && error ? <EmptyState title="Ma’lumotni yuklab bo‘lmadi" hint={error} /> : null}

      {!loading && stats ? (
        <div className="dashboard__content">
          <div className="kpi-grid">
            <KpiCard
              label="Kirim"
              icon="arrowDown"
              tone="teal"
              value={shortMoney(stats.current.incomeMinor, currency)}
              title={formatMinor(stats.current.incomeMinor, currency, { maxDecimals: 0 })}
              deltaPercent={growthPercent(stats.current.incomeMinor, stats.previous.incomeMinor)}
              spark={stats.trend.map((point) => point.incomeMinor)}
            />
            <KpiCard
              label="Chiqim"
              icon="arrowUp"
              tone="amber"
              value={shortMoney(stats.current.expenseMinor, currency)}
              title={formatMinor(stats.current.expenseMinor, currency, { maxDecimals: 0 })}
              deltaPercent={growthPercent(stats.current.expenseMinor, stats.previous.expenseMinor)}
              inverse
              spark={stats.trend.map((point) => point.expenseMinor)}
            />
            <KpiCard
              label="Sof foyda"
              icon="trending"
              tone="blue"
              value={shortMoney(stats.current.profitMinor, currency)}
              title={formatMinor(stats.current.profitMinor, currency, { maxDecimals: 0 })}
              deltaPercent={growthPercent(stats.current.profitMinor, stats.previous.profitMinor)}
              spark={cumulativeProfit(stats.trend)}
            />
            <KpiCard
              label="Foyda marjasi"
              icon="percent"
              tone="rose"
              value={percentText(currentMargin)}
              title={previousMargin === null ? undefined : `Oldingi davr: ${percentText(previousMargin)}`}
              deltaPercent={currentMargin !== null && previousMargin !== null ? currentMargin - previousMargin : null}
              deltaUnit="p.p."
              spark={marginTrend(stats.trend)}
            />
          </div>

          <div className="dash-row dash-row--main">
            <div className="dash-col">
              <CashflowCard
                points={stats.trend}
                current={stats.current}
                previous={stats.previous}
                currency={currency}
              />
              <InsightPanel items={insights} range={range} periodKey={`${preset}:${range?.start ?? ''}`} />
            </div>
            <div className="dash-col">
              <BalanceCard balances={balances} baseCurrency={baseCurrency} />
              <ShareList
                title="To‘lov usullari"
                items={stats.byAccount}
                currency={currency}
                icon="card"
                iconFor={(row) => accountIconOf(accountById(row.id))}
                limit={4}
              />
            </div>
          </div>


          <div className="dash-row dash-row--three">
            <RankList
              title="Savdo nuqtalari"
              current={stats.byPoint}
              previous={stats.previousByPoint}
              currency={currency}
            />
            <ShareList
              title="Chiqim kategoriyalari"
              items={stats.byCategory}
              currency={currency}
              icon="tag"
              iconFor={(row) => categoryIconOf(categoryById(row.id))}
            />
            <FirmOverview cards={stats.firmCards} currency={currency} />
          </div>

          <RecentFeed rows={feed} loading={feedLoading} />

        </div>
      ) : null}
    </>
  );
}
